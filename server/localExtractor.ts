import * as cheerio from 'cheerio';
import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { computeDataRichnessScore } from '../src/lib/scoring.ts';
import type {
  AnalysisSource,
  DataRichnessAnalysis,
  ExtractedTable,
  KeyFigure,
  QuestionRecord,
} from '../src/types/parliament.ts';

// Silence noisy pdfjs warnings in server logs
const PDFJS_VERBOSITY = 0;

function normalizeWhitespace(input: string): string {
  return input.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
}

function cleanCell(input: string): string {
  return normalizeWhitespace(input).replace(/\s*\n\s*/g, ' ');
}

/**
 * Extract structured HTML tables directly from official Lok Sabha .docx files using mammoth + cheerio.
 * Preserves exact headers, rows, and numeric cells with zero OCR error.
 */
async function parseDocxBuffer(buffer: Buffer): Promise<{
  fullText: string;
  tables: ExtractedTable[];
  pageCount?: number;
}> {
  const result = await mammoth.convertToHtml({ buffer });
  const html = result.value || '';
  const $ = cheerio.load(html);

  const tables: ExtractedTable[] = [];
  $('table').each((idx, el) => {
    const rawRows: string[][] = [];
    $(el)
      .find('tr')
      .each((_ri, tr) => {
        const cells: string[] = [];
        $(tr)
          .find('th, td')
          .each((_ci, cell) => {
            cells.push(cleanCell($(cell).text()));
          });
        if (cells.some((c) => c.length > 0)) {
          rawRows.push(cells);
        }
      });

    if (rawRows.length < 2) return;
    const maxCols = Math.max(...rawRows.map((r) => r.length));
    if (maxCols < 2) return;

    // Normalize row lengths
    const normRows = rawRows.map((r) => {
      const padded = [...r];
      while (padded.length < maxCols) padded.push('');
      return padded.slice(0, 16);
    });

    // Skip trivial 2-row metadata header tables (e.g. "GOVERNMENT OF INDIA | MINISTRY OF...")
    const joinedFirst = normRows[0].join(' ').toLowerCase();
    const isBoilerplate =
      normRows.length <= 2 &&
      (joinedFirst.includes('government of india') ||
        joinedFirst.includes('lok sabha') ||
        joinedFirst.includes('answered on') ||
        joinedFirst.includes('to be answered'));
    if (isBoilerplate) return;

    // Look for title heading immediately preceding the table
    let title = '';
    const prevText = cleanCell($(el).prev('p, h1, h2, h3, h4').text());
    if (prevText && prevText.length >= 4 && prevText.length <= 160) {
      title = prevText;
    } else {
      title = `Table ${tables.length + 1}`;
    }

    const headers = normRows[0].slice(0, 16);
    const bodyRows = normRows.slice(1, 121);
    const unitNote =
      normRows.length - 1 > 120
        ? `Showing first 120 of ${normRows.length - 1} rows`
        : undefined;

    tables.push({
      title,
      headers,
      rows: bodyRows,
      rowCount: bodyRows.length,
      columnCount: Math.min(maxCols, 16),
      unitNote,
    });
  });

  // Extract clean plain text across the full document
  $('br').replaceWith('\n');
  $('p, tr, li, h1, h2, h3, h4').append('\n');
  const fullText = $.root()
    .text()
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();

  return { fullText, tables: tables.slice(0, 12) };
}

interface PositionedItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

/**
 * Reconstruct tabular rows from PDF text items using (x, y) coordinates.
 * Works cleanly for Rajya Sabha and Lok Sabha digital PDFs without requiring external AI calls.
 */
function detectTablesFromPdfLines(pageLines: Array<Array<{ x: number; text: string }>>): ExtractedTable[] {
  const tables: ExtractedTable[] = [];

  // Cluster consecutive multi-column lines separated by significant x-gaps or >= 2 distinct columns
  let run: Array<Array<{ x: number; text: string }>> = [];

  const flushRun = (contextTitle: string) => {
    if (run.length < 3) {
      run = [];
      return;
    }

    // Build column bucket anchors from x positions appearing frequently across rows
    const xCoords: number[] = [];
    for (const line of run) {
      for (const seg of line) {
        xCoords.push(seg.x);
      }
    }
    xCoords.sort((a, b) => a - b);

    const anchors: number[] = [];
    for (const x of xCoords) {
      if (anchors.length === 0 || x - anchors[anchors.length - 1] > 28) {
        anchors.push(x);
      } else {
        // gentle running average
        anchors[anchors.length - 1] = Math.round((anchors[anchors.length - 1] + x) / 2);
      }
    }

    // Require at least 2 real columns
    if (anchors.length < 2 || anchors.length > 14) {
      run = [];
      return;
    }

    const mappedRows: string[][] = run.map((line) => {
      const row = new Array<string>(anchors.length).fill('');
      for (const seg of line) {
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < anchors.length; i++) {
          const d = Math.abs(seg.x - anchors[i]);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        row[bestIdx] = row[bestIdx] ? `${row[bestIdx]} ${seg.text}` : seg.text;
      }
      return row.map(cleanCell);
    });

    // Ensure rows actually populate multiple columns consistently (avoid accidental prose splits)
    const multiColRows = mappedRows.filter((r) => r.filter(Boolean).length >= 2).length;
    const numericCells = mappedRows.reduce(
      (sum, r) => sum + r.filter((c) => /\d/.test(c)).length,
      0,
    );
    const hasSlNo = mappedRows.some((r) => /^(sl\.?\s*no\.?|s\.?\s*no\.?|state|year|1\.?)$/i.test(r[0] || ''));

    if (multiColRows >= Math.max(3, Math.floor(mappedRows.length * 0.65)) && (numericCells >= 3 || hasSlNo)) {
      // Remove fully empty columns
      const keepCols: number[] = [];
      for (let c = 0; c < anchors.length; c++) {
        if (mappedRows.some((r) => r[c].length > 0)) keepCols.push(c);
      }
      if (keepCols.length >= 2) {
        const cleanedRows = mappedRows
          .map((r) => keepCols.map((c) => r[c]))
          .filter((r) => r.some(Boolean));
        if (cleanedRows.length >= 3) {
          const headers = cleanedRows[0];
          const body = cleanedRows.slice(1, 101);
          const joinedH = headers.join(' ').toLowerCase();
          const isHeaderNoise =
            body.length <= 2 &&
            (joinedH.includes('government of india') || joinedH.includes('to be answered on'));
          if (!isHeaderNoise) {
            tables.push({
              title: contextTitle || `Annexure Table ${tables.length + 1}`,
              headers,
              rows: body,
              rowCount: body.length,
              columnCount: headers.length,
              unitNote:
                cleanedRows.length - 1 > 100
                  ? `Showing first 100 of ${cleanedRows.length - 1} rows`
                  : undefined,
            });
          }
        }
      }
    }

    run = [];
  };

  let lastHeading = '';
  for (let i = 0; i < pageLines.length; i++) {
    const line = pageLines[i];
    const lineText = line.map((s) => s.text).join(' ').trim();
    if (!lineText) {
      flushRun(lastHeading);
      continue;
    }

    const isPossibleTableLine =
      line.length >= 2 &&
      // Reject regular narrative lines where spacing splits are small
      line.some((seg, si) => si > 0 && seg.x > line[si - 1].x + 20);

    if (isPossibleTableLine) {
      run.push(line);
    } else {
      flushRun(lastHeading);
      if (
        lineText.length >= 4 &&
        lineText.length <= 130 &&
        !/^(government of india|ministry of|lok sabha|rajya sabha|starred|unstarred)/i.test(lineText)
      ) {
        lastHeading = lineText;
      }
    }
  }
  flushRun(lastHeading);

  return tables;
}

async function parsePdfBuffer(buffer: Buffer): Promise<{
  fullText: string;
  tables: ExtractedTable[];
  pageCount: number;
}> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    verbosity: PDFJS_VERBOSITY,
    useSystemFonts: true,
    disableFontFace: true,
  });

  const pdfDoc = await loadingTask.promise;
  try {
    const pageCount = pdfDoc.numPages || 0;
    const maxPagesToParse = Math.min(pageCount, 40);
    const allTextLines: string[] = [];
    const allTables: ExtractedTable[] = [];

    for (let p = 1; p <= maxPagesToParse; p++) {
      const page = await pdfDoc.getPage(p);
      const content = await page.getTextContent();
      const positioned: PositionedItem[] = [];

      for (const rawItem of content.items) {
        if (!('str' in rawItem)) continue;
        const text = rawItem.str.replace(/\u00a0/g, ' ');
        if (!text.trim()) continue;
        const transform = rawItem.transform;
        const x = Math.round(transform[4]);
        const y = Math.round(transform[5]);
        const width = Math.round(rawItem.width || 0);
        positioned.push({ str: text, x, y, width });
      }

      // Group items into horizontal rows (within 3.5pt Y tolerance)
      positioned.sort((a, b) => {
        if (Math.abs(b.y - a.y) > 3) return b.y - a.y;
        return a.x - b.x;
      });

      const rows: PositionedItem[][] = [];
      for (const item of positioned) {
        const lastRow = rows[rows.length - 1];
        if (lastRow && Math.abs(lastRow[0].y - item.y) <= 3.5) {
          lastRow.push(item);
        } else {
          rows.push([item]);
        }
      }

      // Within each row, merge adjacent tokens separated by tiny gap (< 10pt) into cell segments
      const pageLineSegments: Array<Array<{ x: number; text: string }>> = [];
      for (const row of rows) {
        row.sort((a, b) => a.x - b.x);
        const segs: Array<{ x: number; text: string }> = [];
        let prevEnd = -999;
        for (const item of row) {
          const clean = item.str.trim();
          if (!clean) continue;
          if (segs.length > 0 && item.x - prevEnd < 10) {
            segs[segs.length - 1].text += ` ${clean}`;
          } else {
            segs.push({ x: item.x, text: clean });
          }
          prevEnd = Math.max(prevEnd, item.x + Math.max(item.width, clean.length * 4));
        }
        if (segs.length > 0) {
          pageLineSegments.push(segs);
          allTextLines.push(segs.map((s) => s.text).join('  '));
        }
      }

      if (allTables.length < 12) {
        const pageTables = detectTablesFromPdfLines(pageLineSegments);
        for (const t of pageTables) {
          if (allTables.length >= 12) break;
          allTables.push({
            ...t,
            title: t.title || `Page ${p} Table ${allTables.length + 1}`,
          });
        }
      }
    }

    return {
      fullText: allTextLines.join('\n').trim(),
      tables: allTables,
      pageCount,
    };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

function extractKeyFiguresFromText(text: string): KeyFigure[] {
  const figures: KeyFigure[] = [];
  const seen = new Set<string>();

  // Currency/monetary values
  const currencyRegex = /([A-Za-z][^.\n]{0,45}?)((?:₹|Rs\.?\s*)\d[\d,]*(?:\.\d+)?\s*(?:crore|crores|cr\.?|lakh|lakhs|billion|million)?|\d[\d,]*(?:\.\d+)?\s*(?:crore|crores|lakh|lakhs))/gi;
  let m: RegExpExecArray | null;
  while ((m = currencyRegex.exec(text)) !== null && figures.length < 5) {
    const val = normalizeWhitespace(m[2]);
    if (seen.has(val.toLowerCase())) continue;
    seen.add(val.toLowerCase());
    const label = normalizeWhitespace(m[1]).replace(/^[,;:\-–()]+/, '').slice(-52) || 'Amount reported';
    figures.push({ label, value: val });
  }

  // Percentages
  const pctRegex = /([A-Za-z][^.\n]{0,45}?)(\b\d{1,3}(?:\.\d+)?\s*%)/gi;
  while ((m = pctRegex.exec(text)) !== null && figures.length < 8) {
    const val = normalizeWhitespace(m[2]);
    if (seen.has(val.toLowerCase())) continue;
    seen.add(val.toLowerCase());
    const label = normalizeWhitespace(m[1]).replace(/^[,;:\-–()]+/, '').slice(-52) || 'Share / rate reported';
    figures.push({ label, value: val });
  }

  return figures;
}

function detectCaveatsFromText(text: string): string[] {
  const caveats: string[] = [];
  const checks: Array<{ re: RegExp; note: string }> = [
    { re: /information is being collected/i, note: 'Reply states that some information is still being collected and will be laid on the Table.' },
    { re: /not maintained centrally|not maintained at the central|not maintained by/i, note: 'Ministry states specific data is not maintained centrally.' },
    { re: /sub[- ]?judice|pending in (?:the )?(?:court|tribunal)/i, note: 'Parts of the matter are noted as sub-judice or pending in court.' },
    { re: /provisional(?:ly)?/i, note: 'Reply notes that reported figures are provisional.' },
    { re: /under consideration|under examination/i, note: 'Policy action or proposal is described as under consideration/examination.' },
    { re: /not available|data is nil|\bnil\b/i, note: 'One or more fields are reported as Nil or not available.' },
  ];
  for (const c of checks) {
    if (c.re.test(text)) caveats.push(c.note);
  }
  return caveats;
}

function buildFactualSummary(
  record: QuestionRecord,
  fullText: string,
  tables: ExtractedTable[],
  numericCount: number,
): { questionSummary: string; newsroomSummary: string; suggestedHeadline: string; storyAngles: string[] } {
  // Attempt to isolate ANSWER section if present
  const answerIdx = fullText.search(/\bANSWER\b/i);
  const answerSnippetRaw = answerIdx >= 0 ? fullText.slice(answerIdx + 6) : fullText;
  const cleanedAnswer = answerSnippetRaw
    .replace(/\*{2,}|-{3,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Take first 2–3 clean sentences (~360 chars) strictly from the document
  const sentences = cleanedAnswer
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20 && !/^ministry of|^government of india|^star(?:red)?|^unstar/i.test(s));

  const excerpt = sentences.slice(0, 2).join(' ').slice(0, 380);

  const tablePhrase =
    tables.length > 0
      ? `${tables.length} structured table${tables.length === 1 ? '' : 's'} (${tables.reduce((s, t) => s + t.rowCount, 0)} rows)`
      : 'no structured tables';

  const newsroomSummary = excerpt
    ? `${excerpt}${excerpt.length >= 375 ? '…' : ''} [Extracted ${tablePhrase} and ${numericCount.toLocaleString('en-IN')} numeric tokens from the official reply.]`
    : `Official ${record.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha'} reply by ${record.ministry} containing ${tablePhrase} and ${numericCount.toLocaleString('en-IN')} numeric tokens.`;

  const questionSummary = record.questionText
    ? record.questionText.slice(0, 280)
    : `Question regarding "${record.subject}" directed to ${record.ministry}.`;

  const suggestedHeadline =
    tables.length > 0
      ? `${record.subject} (${tables.length} data table${tables.length === 1 ? '' : 's'})`
      : record.subject;

  const storyAngles: string[] = [];
  if (tables.length > 0) {
    const largest = [...tables].sort((a, b) => b.rowCount * b.columnCount - a.rowCount * a.columnCount)[0];
    storyAngles.push(
      `Inspect "${largest.title}" (${largest.rowCount} rows × ${largest.columnCount} columns) in spreadsheet view for outliers and top/bottom rankings.`,
    );
  }
  if (/state|ut\b|district/i.test(fullText)) {
    storyAngles.push('Check for state-wise or regional disparities reported in the ministry reply.');
  }
  if (/\b202[0-6]\b.*\b202[0-6]\b/.test(fullText)) {
    storyAngles.push('Compare multi-year trend shifts across the reported calendar or fiscal years.');
  }
  if (storyAngles.length === 0) {
    storyAngles.push('Click "Enhance with AI Brief" to generate custom narrative story angles from this document.');
  }

  return { questionSummary, newsroomSummary, suggestedHeadline, storyAngles };
}

export async function analyzeDocumentLocally(params: {
  record: QuestionRecord;
  buffer: Buffer;
  kind: 'docx' | 'pdf';
}): Promise<DataRichnessAnalysis> {
  const { record, buffer, kind } = params;
  let fullText = '';
  let tables: ExtractedTable[] = [];
  let pageCount: number | undefined;
  let analysisSource: AnalysisSource = kind === 'docx' ? 'local_docx' : 'local_pdf';

  if (kind === 'docx') {
    const parsed = await parseDocxBuffer(buffer);
    fullText = parsed.fullText;
    tables = parsed.tables;
  } else {
    const parsed = await parsePdfBuffer(buffer);
    fullText = parsed.fullText;
    tables = parsed.tables;
    pageCount = parsed.pageCount;
  }

  if (fullText.length < 30 && tables.length === 0) {
    throw new Error(
      kind === 'pdf'
        ? `Scanned image-only PDF (${pageCount || 1} page${pageCount === 1 ? '' : 's'}, no selectable text)`
        : 'Empty or unreadable DOCX file',
    );
  }

  const keyFigures = extractKeyFiguresFromText(fullText);
  const dataGapsAndCaveats = detectCaveatsFromText(fullText);

  // Initial score pass strictly on real extracted fullText and tables
  const computed = computeDataRichnessScore({
    tables,
    newsroomSummary: '',
    questionSummary: record.questionText || record.subject,
    storyAngles: [],
    keyFigures,
    rawTextHint: fullText,
  });

  const summary = buildFactualSummary(record, fullText, tables, computed.numericTokenCount);

  return {
    ...computed,
    analysisSource,
    extractedTables: tables,
    questionSummary: summary.questionSummary,
    newsroomSummary: summary.newsroomSummary,
    suggestedHeadline: summary.suggestedHeadline,
    storyAngles: summary.storyAngles,
    keyFigures,
    dataGapsAndCaveats,
    pdfBytes: buffer.byteLength,
    pageCount,
    analyzedAt: new Date().toISOString(),
  };
}

export function analyzePortalTextFallback(record: QuestionRecord): DataRichnessAnalysis {
  const fullText = `${record.questionText || ''}\n${record.answerText || ''}`.trim();
  if (fullText.length < 25) {
    throw new Error('No downloadable official PDF/DOCX or reply text available yet');
  }
  const keyFigures = extractKeyFiguresFromText(fullText);
  const dataGapsAndCaveats = detectCaveatsFromText(fullText);
  const computed = computeDataRichnessScore({
    tables: [],
    newsroomSummary: '',
    questionSummary: record.questionText || record.subject,
    storyAngles: [],
    keyFigures,
    rawTextHint: fullText,
  });
  const summary = buildFactualSummary(record, fullText, [], computed.numericTokenCount);

  return {
    ...computed,
    analysisSource: 'local_text',
    extractedTables: [],
    questionSummary: summary.questionSummary,
    newsroomSummary: summary.newsroomSummary,
    suggestedHeadline: summary.suggestedHeadline,
    storyAngles: summary.storyAngles,
    keyFigures,
    dataGapsAndCaveats,
    analyzedAt: new Date().toISOString(),
  };
}
