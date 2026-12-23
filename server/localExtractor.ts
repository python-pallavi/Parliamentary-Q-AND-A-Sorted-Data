import * as cheerio from 'cheerio';
import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { computeDataRichnessScore, type ComputedRichness } from '../src/lib/scoring.ts';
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
  return input
    .replace(/\u00a0/g, ' ')
    .replace(/Â·/g, '; ')
    .replace(/·/g, '; ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function cleanCell(input: string): string {
  return normalizeWhitespace(input).replace(/\s*\n\s*/g, ' ');
}

function toTitleCaseMinistry(raw: string): string {
  const cleaned = normalizeWhitespace(raw);
  if (cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned)) {
    const minor = new Set(['and', 'of', 'the', 'for', 'in', 'on', 'to', 'by']);
    return cleaned
      .toLowerCase()
      .split(' ')
      .map((w, idx) => (idx > 0 && minor.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(' ');
  }
  return cleaned;
}

function normalizeHeaderForCompare(headers: string[]): string[] {
  return headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
}

function headersMatch(h1: string[], h2: string[]): boolean {
  if (h1.length === 0 || h1.length !== h2.length) return false;
  const n1 = normalizeHeaderForCompare(h1);
  const n2 = normalizeHeaderForCompare(h2);
  let matches = 0;
  let compared = 0;
  for (let i = 0; i < n1.length; i++) {
    if (!n1[i] && !n2[i]) continue;
    compared += 1;
    if (n1[i] === n2[i] || (n1[i].length >= 4 && n2[i].includes(n1[i])) || (n2[i].length >= 4 && n1[i].includes(n2[i]))) {
      matches += 1;
    }
  }
  return compared > 0 && matches / compared >= 0.7;
}

function parseLeadingSlNo(row: string[]): number | null {
  const first = (row[0] || '').trim().replace(/[.)]+$/, '');
  if (/^\d{1,3}$/.test(first)) {
    const n = Number(first);
    if (n >= 1 && n <= 999) return n;
  }
  return null;
}

/**
 * Merges consecutive continuation tables across adjacent PDF pages so a single
 * multi-page table is NEVER counted twice in Tables Found.
 */
function mergeContinuationTables(tables: ExtractedTable[]): ExtractedTable[] {
  const merged: ExtractedTable[] = [];

  for (const current of tables) {
    if (merged.length === 0) {
      merged.push({ ...current, rows: [...current.rows] });
      continue;
    }
    const prev = merged[merged.length - 1];
    const sameCols = prev.columnCount === current.columnCount;
    const isContdTitle = /\b(?:contd\.?|cont'd\.?|continued)\b/i.test(current.title || '');
    const repeatedHeaders = headersMatch(prev.headers, current.headers);

    const prevLastSl = prev.rows.length > 0 ? parseLeadingSlNo(prev.rows[prev.rows.length - 1]) : null;
    const currHeaderSl = parseLeadingSlNo(current.headers);
    const currFirstSl = current.rows.length > 0 ? parseLeadingSlNo(current.rows[0]) : null;
    const sequentialWithoutHeader =
      prevLastSl !== null && currHeaderSl !== null && currHeaderSl === prevLastSl + 1;
    const sequentialWithHeader =
      prevLastSl !== null && currFirstSl !== null && currFirstSl === prevLastSl + 1;

    if (sameCols && (repeatedHeaders || isContdTitle || sequentialWithoutHeader || sequentialWithHeader)) {
      const rowsToAppend: string[][] = [];
      if (sequentialWithoutHeader && !repeatedHeaders) {
        // current.headers is actually the next data row on the continuation page
        rowsToAppend.push(current.headers);
      } else if (!repeatedHeaders && currHeaderSl !== null && prevLastSl !== null) {
        rowsToAppend.push(current.headers);
      }
      rowsToAppend.push(...current.rows);

      const combinedRows = [...prev.rows, ...rowsToAppend].slice(0, 200);
      prev.rows = combinedRows;
      prev.rowCount = combinedRows.length;
      continue;
    }

    merged.push({ ...current, rows: [...current.rows] });
  }

  return merged;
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
  $('table').each((_idx, el) => {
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

    const normRows = rawRows.map((r) => {
      const padded = [...r];
      while (padded.length < maxCols) padded.push('');
      return padded.slice(0, 16);
    });

    const joinedFirst = normRows[0].join(' ').toLowerCase();
    const isBoilerplate =
      normRows.length <= 2 &&
      (joinedFirst.includes('government of india') ||
        joinedFirst.includes('lok sabha') ||
        joinedFirst.includes('answered on') ||
        joinedFirst.includes('to be answered'));
    if (isBoilerplate) return;

    let title = '';
    const prevText = cleanCell($(el).prev('p, h1, h2, h3, h4').text());
    if (prevText && prevText.length >= 4 && prevText.length <= 160) {
      title = prevText;
    } else {
      title = `Table ${tables.length + 1}`;
    }

    const headers = normRows[0].slice(0, 16);
    const bodyRows = normRows.slice(1, 151);
    const unitNote =
      normRows.length - 1 > 150
        ? `Showing first 150 of ${normRows.length - 1} rows`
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

  $('br').replaceWith('\n');
  $('p, tr, li, h1, h2, h3, h4').append('\n');
  const fullText = $.root()
    .text()
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();

  const merged = mergeContinuationTables(tables);
  return { fullText, tables: merged.slice(0, 25) };
}

interface PositionedItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

function detectTablesFromPdfLines(pageLines: Array<Array<{ x: number; text: string }>>): ExtractedTable[] {
  const tables: ExtractedTable[] = [];
  let run: Array<Array<{ x: number; text: string }>> = [];

  const flushRun = (contextTitle: string) => {
    if (run.length < 3) {
      run = [];
      return;
    }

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
        anchors[anchors.length - 1] = Math.round((anchors[anchors.length - 1] + x) / 2);
      }
    }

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

    const multiColRows = mappedRows.filter((r) => r.filter(Boolean).length >= 2).length;
    const numericCells = mappedRows.reduce(
      (sum, r) => sum + r.filter((c) => /\d/.test(c)).length,
      0,
    );
    const hasSlNo = mappedRows.some((r) =>
      /^(sl\.?\s*no\.?|s\.?\s*no\.?|state|year|1\.?)$/i.test(r[0] || ''),
    );

    if (multiColRows >= Math.max(3, Math.floor(mappedRows.length * 0.65)) && (numericCells >= 3 || hasSlNo)) {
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
          const body = cleanedRows.slice(1, 151);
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
                cleanedRows.length - 1 > 150
                  ? `Showing first 150 of ${cleanedRows.length - 1} rows`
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
    const maxPagesToParse = Math.min(pageCount, 80);
    const allTextLines: string[] = [];
    const rawTables: ExtractedTable[] = [];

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

      const pageTables = detectTablesFromPdfLines(pageLineSegments);
      for (const t of pageTables) {
        rawTables.push({
          ...t,
          title: t.title || `Page ${p} Table`,
        });
      }
    }

    // Merge multi-page continuation tables so Tables Found is accurate and not double-counted
    const mergedTables = mergeContinuationTables(rawTables).slice(0, 25);

    return {
      fullText: allTextLines.join('\n').trim(),
      tables: mergedTables,
      pageCount,
    };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

function extractKeyFiguresFromText(text: string): KeyFigure[] {
  const figures: KeyFigure[] = [];
  const seen = new Set<string>();

  const currencyRegex = /([A-Za-z][^.\n]{0,45}?)((?:Rs\.?\s*|INR\s*)\d[\d,]*(?:\.\d+)?\s*(?:crore|crores|cr\.?|lakh|lakhs|billion|million)?|\d[\d,]*(?:\.\d+)?\s*(?:crore|crores|lakh|lakhs))/gi;
  let m: RegExpExecArray | null;
  while ((m = currencyRegex.exec(text)) !== null && figures.length < 5) {
    const val = normalizeWhitespace(m[2]);
    if (seen.has(val.toLowerCase())) continue;
    seen.add(val.toLowerCase());
    const label = normalizeWhitespace(m[1]).replace(/^[,;:\-–()]+/, '').slice(-52) || 'Amount reported';
    figures.push({ label, value: val });
  }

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
    { re: /under consideration|under examination/i, note: 'Policy action or proposal is described as under consideration or examination.' },
    { re: /not available|data is nil|\bnil\b/i, note: 'One or more fields are reported as Nil or not available.' },
  ];
  for (const c of checks) {
    if (c.re.test(text)) caveats.push(c.note);
  }
  return caveats;
}

// ---------------------------------------------------------------------------
// Strict numeric parsing & verified data-journalism story angle generator
// ---------------------------------------------------------------------------

function parseStrictNumber(cell: string): number | null {
  const raw = String(cell ?? '').trim();
  if (!raw || /^(nil|n\/a|na|-+|—|\*+|not available|nr)$/i.test(raw)) return null;
  // Strip currency prefix & commas, reject strings containing letters/slashes/hyphens (ranges)
  const cleaned = raw.replace(/^(?:Rs\.?|INR|₹|\$)\s*/i, '').replace(/,/g, '').trim();
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function formatNumCompact(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) >= 100 && Number.isInteger(n)) return n.toLocaleString('en-IN');
  return n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function cleanMetricHeader(h: string): string {
  return normalizeWhitespace(h)
    .replace(/\(.*?\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 42);
}

function isTotalRow(row: string[]): boolean {
  const joined = row.slice(0, 3).join(' ').toLowerCase();
  return /\b(?:grand total|all[- ]?india|total)\b/.test(joined);
}

function isPartialPeriodHeader(h: string): boolean {
  return /\b(?:as\s*on|till|up\s*to|upto|ytd|provisional|prov\.?|apr[-–]|jan[-–]|feb[-–]|mar[-–]|may[-–]|jun[-–]|jul[-–]|aug[-–]|sep[-–]|oct[-–]|nov[-–]|dec[-–])/i.test(
    h,
  );
}

function isYearOrFyHeader(h: string): { label: string; sortKey: number; isPartial: boolean } | null {
  const s = normalizeWhitespace(h);
  const isPartial = isPartialPeriodHeader(s);
  const fyMatch = s.match(/\b(?:FY\s*)?((?:19|20)\d{2})\s*[-–/]\s*(\d{2}|(?:19|20)\d{2})\b/i);
  if (fyMatch) {
    const y1 = Number(fyMatch[1]);
    const y2 = fyMatch[2].length === 2 ? Number(String(y1).slice(0, 2) + fyMatch[2]) : Number(fyMatch[2]);
    if (y2 === y1 + 1 && y1 >= 1990 && y1 <= 2030) {
      const short2 = fyMatch[2].length === 4 ? fyMatch[2].slice(2) : fyMatch[2].padStart(2, '0');
      return { label: `FY ${y1}-${short2}`, sortKey: y1, isPartial };
    }
  }
  const calMatch = s.match(/^(?:year\s*)?((?:19|20)\d{2})(?:\s*\(.*?\))?$/i);
  if (calMatch) {
    const y = Number(calMatch[1]);
    if (y >= 1990 && y <= 2030) return { label: String(y), sortKey: y, isPartial };
  }
  return null;
}

function isDataRowLikeHeader(headers: string[]): boolean {
  const nonEmpty = headers.map((h) => normalizeWhitespace(h)).filter(Boolean);
  if (nonEmpty.length === 0) return true;

  // Reject header cells that are strictly numeric counts (excluding valid FY/year headers like "2022-23" or "2024")
  let strictNumericCount = 0;
  for (const h of nonEmpty) {
    if (isYearOrFyHeader(h)) continue;
    if (parseStrictNumber(h) !== null) strictNumericCount += 1;
  }
  if (strictNumericCount >= 2) return true;
  if (nonEmpty.length >= 2 && strictNumericCount / nonEmpty.length >= 0.4) return true;

  const first = nonEmpty[0];
  // e.g., "1 Karnataka", "5 Jharkhand", "12 Assam"
  if (/^\d{1,3}[.)]?\s+[A-Za-z]/.test(first) && !/^\d+(?:st|nd|rd|th)\b/i.test(first)) {
    return true;
  }
  // e.g., ["1", "Andaman & Nicobar Islands", "626"]
  if (/^\d{1,3}[.)]?$/.test(first) && strictNumericCount >= 1) {
    return true;
  }
  return false;
}

function stripLeadingSerialNo(label: string): string {
  return normalizeWhitespace(label)
    .replace(/^\d{1,3}[.)]?\s+(?=[A-Za-z])/, '')
    .trim();
}

function isTemporalLabel(label: string): boolean {
  const s = normalizeWhitespace(label);
  if (!s) return false;
  if (isYearOrFyHeader(s)) return true;
  if (/\b(?:19|20)\d{2}\s*[-–/]\s*\d{2,4}\b/.test(s)) return true;
  if (/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s*[-–'\s]\s*(?:\d{2,4}|[a-z]{3,9})/i.test(s)) {
    return true;
  }
  if (/^\d+(?:st|nd|rd|th)\s+instal+ment\b/i.test(s)) return true;
  if (/^(?:q[1-4]|h[12]|fy)\s*['-]?\d{2,4}/i.test(s)) return true;
  return false;
}

function resolveEffectiveTable(table: ExtractedTable): {
  title: string;
  headers: string[];
  rows: string[][];
} | null {
  if (!table.headers || table.headers.length < 2 || table.rows.length < 2) return null;

  let title = normalizeWhitespace(table.title || '');
  let headers = table.headers.map((h) => normalizeWhitespace(h));
  let rows = table.rows;

  const nonEmptyHeaders = headers.filter(Boolean);
  // Promote rows[0] when headers is a single-cell merged banner/title row (e.g. "NCDC Fisheries and FFPO | Total Release (₹ lakh)")
  if (nonEmptyHeaders.length === 1 && rows.length >= 2) {
    const candidate = rows[0].map((c) => normalizeWhitespace(c));
    const candidateNonEmpty = candidate.filter(Boolean);
    if (candidateNonEmpty.length >= 2 && !isDataRowLikeHeader(candidate)) {
      title = nonEmptyHeaders[0] || title;
      headers = candidate;
      rows = rows.slice(1);
    }
  }

  // Skip malformed/headerless PDF continuation fragments where headers is actually a data row
  if (isDataRowLikeHeader(headers)) return null;
  if (rows.length < 2) return null;

  return { title, headers, rows };
}

function isUsableMetricTitle(title: string): boolean {
  const t = cleanMetricHeader(title);
  if (!t || t.length < 4 || t.length > 48) return false;
  if (/^table\s*\d+$/i.test(t)) return false;
  if (/^(?:cost|years?|details?|mandya|kashmir|pradesh|formulation|daman\s*&\s*diu)$/i.test(t)) return false;
  if (/[:]$/.test(title.trim())) return false;
  if (/(?:for the last|is as under|to november|to march)/i.test(t)) return false;
  return true;
}

/**
 * Generates up to 3 concise, mathematically verified data-journalism story ideas
 * computed strictly from real extracted table cells.
 * Never invents percentages; verifies numerator & denominator before emitting any %.
 * Returns ["Further data analysis required."] when no strong verified finding exists.
 */
function extractVerifiedStoryIdeas(
  tables: ExtractedTable[],
  dataPeriod: string,
): string[] {
  const ideas: string[] = [];
  const seenKeys = new Set<string>();

  const pushIdea = (key: string, text: string) => {
    if (ideas.length >= 3 || seenKeys.has(key)) return;
    seenKeys.add(key);
    ideas.push(normalizeWhitespace(text));
  };

  for (const rawTable of tables) {
    if (ideas.length >= 3) break;
    const table = resolveEffectiveTable(rawTable);
    if (!table) continue;

    // Identify label column (prefer State/UT/District/Category/Ministry/Scheme/Name, skip Sl. No.)
    let labelCol = -1;
    for (let c = 0; c < table.headers.length; c++) {
      const hl = table.headers[c].toLowerCase().trim();
      if (/^(sl\.?\s*no\.?|s\.?\s*no\.?|sr\.?\s*no\.?|s\.?\s*n\.?|#)$/.test(hl)) continue;
      if (/state|ut|district|category|sector|scheme|ministry|department|year|period|name|bank|region|zone|type|item|component|commodity/.test(hl)) {
        labelCol = c;
        break;
      }
    }
    if (labelCol < 0) {
      for (let c = 0; c < table.headers.length; c++) {
        const hl = table.headers[c].toLowerCase().trim();
        if (hl && !/^(sl\.?\s*no\.?|s\.?\s*no\.?|sr\.?\s*no\.?|s\.?\s*n\.?|#)$/.test(hl)) {
          labelCol = c;
          break;
        }
      }
    }

    const totalRow = table.rows.find(isTotalRow) || null;
    const dataRows = table.rows.filter((r) => !isTotalRow(r));
    if (dataRows.length < 2) continue;

    // 1. Check multi-year column trend (prefer FULL years; skip partial "as on date" / "Apr-Oct" columns)
    const yearCols: Array<{ idx: number; label: string; sortKey: number; isPartial: boolean }> = [];
    table.headers.forEach((h, idx) => {
      const parsed = isYearOrFyHeader(h);
      if (parsed && !parsed.isPartial) yearCols.push({ idx, ...parsed });
    });
    yearCols.sort((a, b) => a.sortKey - b.sortKey);

    if (yearCols.length >= 2) {
      const firstCol = yearCols[0];
      const lastCol = yearCols[yearCols.length - 1];
      let vFirst: number | null = null;
      let vLast: number | null = null;

      if (totalRow) {
        vFirst = parseStrictNumber(totalRow[firstCol.idx]);
        vLast = parseStrictNumber(totalRow[lastCol.idx]);
      } else if (dataRows.length >= 3) {
        const firstVals = dataRows.map((r) => parseStrictNumber(r[firstCol.idx])).filter((n): n is number => n !== null);
        const lastVals = dataRows.map((r) => parseStrictNumber(r[lastCol.idx])).filter((n): n is number => n !== null);
        if (firstVals.length === lastVals.length && firstVals.length >= 3) {
          vFirst = firstVals.reduce((a, b) => a + b, 0);
          vLast = lastVals.reduce((a, b) => a + b, 0);
        }
      }

      if (vFirst !== null && vLast !== null && vFirst > 0 && vLast >= 0) {
        const pct = ((vLast - vFirst) / vFirst) * 100;
        const absPct = Math.abs(pct);
        if (absPct >= 5 && absPct <= 5000) {
          const shortMetric = isUsableMetricTitle(table.title)
            ? cleanMetricHeader(table.title)
            : 'Total reported figure';
          const verb =
            pct >= 100
              ? `more than doubles (+${pct.toFixed(1)}%)`
              : pct > 0
                ? `rises ${pct.toFixed(1)}%`
                : `falls ${absPct.toFixed(1)}%`;
          pushIdea(
            `trend-${firstCol.label}-${lastCol.label}`,
            `${shortMetric} ${verb} from ${firstCol.label} (${formatNumCompact(vFirst)}) to ${lastCol.label} (${formatNumCompact(vLast)})`,
          );
        }
      }
    }

    // 2. Check Allocation/Sanctioned/Target vs Expenditure/Utilized/Achieved/Vacant pairs
    const pairs: Array<{ numRe: RegExp; denRe: RegExp; phrase: (pct: string, num: number, den: number) => string }> = [
      {
        numRe: /\b(?:utili[sz]ed|expenditure|spent|actual)\b/i,
        denRe: /\b(?:allocat|sanction|approv|budget|outlay|released)\b/i,
        phrase: (pct, n, d) => `Reported utilization/expenditure stands at ${pct}% of allocated funds (${formatNumCompact(n)} of ${formatNumCompact(d)})`,
      },
      {
        numRe: /\b(?:achiev|completed|constructed|installed|filled)\b/i,
        denRe: /\b(?:target|sanctioned|approved|planned)\b/i,
        phrase: (pct, n, d) => `Achievement reaches ${pct}% against reported target (${formatNumCompact(n)} of ${formatNumCompact(d)})`,
      },
      {
        numRe: /\b(?:vacant|vacancies|unfilled)\b/i,
        denRe: /\b(?:sanctioned|total posts|total strength)\b/i,
        phrase: (pct, n, d) => `${pct}% of sanctioned posts are reported vacant (${formatNumCompact(n)} of ${formatNumCompact(d)})`,
      },
    ];

    for (const pair of pairs) {
      const denIdx = table.headers.findIndex((h) => pair.denRe.test(h) && !/%/.test(h));
      const numIdx = table.headers.findIndex((h, idx) => idx !== denIdx && pair.numRe.test(h) && !/%/.test(h));
      if (denIdx < 0 || numIdx < 0) continue;

      let numSum: number | null = null;
      let denSum: number | null = null;
      if (totalRow) {
        numSum = parseStrictNumber(totalRow[numIdx]);
        denSum = parseStrictNumber(totalRow[denIdx]);
      } else if (dataRows.length >= 2) {
        let validPairs = 0;
        let ns = 0;
        let ds = 0;
        for (const row of dataRows) {
          const nv = parseStrictNumber(row[numIdx]);
          const dv = parseStrictNumber(row[denIdx]);
          if (nv !== null && dv !== null && dv >= 0 && nv >= 0) {
            ns += nv;
            ds += dv;
            validPairs += 1;
          }
        }
        if (validPairs >= 2 && ds > 0) {
          numSum = ns;
          denSum = ds;
        }
      }
      if (numSum !== null && denSum !== null && denSum > 0 && numSum >= 0 && numSum <= denSum * 2) {
        const pct = ((numSum / denSum) * 100).toFixed(1);
        const suffix = dataPeriod !== 'Data period not clearly specified' ? ` (${dataPeriod})` : '';
        pushIdea(`pair-${numIdx}-${denIdx}`, `${pair.phrase(pct, numSum, denSum)}${suffix}`);
      }
    }

    // 3. Check State-wise / Entity-wise share of total & highest-vs-lowest gap
    if (labelCol >= 0 && dataRows.length >= 4) {
      const labelHeader = table.headers[labelCol].toLowerCase().trim();
      // NEVER treat a time-series/year/period/instalment table as an entity-share breakdown
      const labelIsTemporalCol = /\b(?:year|fy|financial|period|instal+ment|month|quarter|date|season)\b/i.test(
        labelHeader,
      );
      // Skip tables that have a SEPARATE year/FY index column alongside entity labels (e.g., LS Q.36 Table 3 repeating Project Type across years)
      const hasSeparateTimeIndexCol = table.headers.some(
        (h, idx) => idx !== labelCol && /^(?:fy|year|financial\s*year|period|date)$/i.test(h.trim()),
      );
      if (labelIsTemporalCol || hasSeparateTimeIndexCol) continue;

      // Prefer a Cumulative / Total column first, otherwise non-partial numeric columns
      const candidateCols: number[] = [];
      for (let c = 0; c < table.headers.length; c++) {
        if (c === labelCol) continue;
        const headerRaw = table.headers[c].trim();
        if (!headerRaw) continue;
        if (/^(sl\.?\s*no\.?|s\.?\s*no\.?|sr\.?\s*no\.?|year|code|%|percent|share)/i.test(headerRaw)) continue;
        if (/%|percent|ratio|growth|change|share|rank/i.test(headerRaw)) continue;
        if (parseStrictNumber(headerRaw) !== null) continue;
        if (isPartialPeriodHeader(headerRaw)) continue;
        candidateCols.push(c);
      }
      // Sort so "cumulative" / "total" columns are evaluated first
      candidateCols.sort((a, b) => {
        const aScore = /\b(?:cumulative|grand\s*total|total)\b/i.test(table.headers[a]) ? 0 : 1;
        const bScore = /\b(?:cumulative|grand\s*total|total)\b/i.test(table.headers[b]) ? 0 : 1;
        return aScore - bScore;
      });

      for (const c of candidateCols) {
        if (ideas.length >= 3) break;
        const headerRaw = table.headers[c].trim();
        const colFy = isYearOrFyHeader(headerRaw);

        const entries: Array<{ label: string; value: number }> = [];
        const seenLabels = new Set<string>();
        let hasDuplicateLabels = false;

        for (const r of dataRows) {
          const rawLbl = normalizeWhitespace(r[labelCol] || '');
          if (!rawLbl || isTemporalLabel(rawLbl)) continue;
          const lbl = stripLeadingSerialNo(rawLbl);
          const val = parseStrictNumber(r[c]);
          if (!lbl || lbl.length > 48 || /^\d+$/.test(lbl) || val === null || val < 0) continue;
          const lblKey = lbl.toLowerCase();
          if (seenLabels.has(lblKey)) {
            hasDuplicateLabels = true;
            break;
          }
          seenLabels.add(lblKey);
          entries.push({ label: lbl, value: val });
        }
        // Skip tables with duplicate entity rows to avoid single-year vs multi-year mismatches
        if (hasDuplicateLabels || entries.length < 4) continue;

        const sorted = [...entries].sort((a, b) => b.value - a.value);
        const top = sorted[0];
        const nonZeroSorted = sorted.filter((e) => e.value > 0);
        if (top.value <= 0) continue;

        const sumEntries = entries.reduce((s, e) => s + e.value, 0);
        const totalFromRow = totalRow ? parseStrictNumber(totalRow[c]) : null;
        // Guard against incomplete PDF continuation tables: if Total row exists and differs >15% from sum, skip!
        if (totalFromRow !== null && totalFromRow > 0 && Math.abs(totalFromRow - sumEntries) > totalFromRow * 0.15) {
          continue;
        }
        const denom = totalFromRow !== null && totalFromRow >= top.value ? totalFromRow : sumEntries;

        const cleanedHeader = cleanMetricHeader(headerRaw);
        const isGenericTotal = /^(?:reported\s+total|total|grand\s+total|cumulative)$/i.test(cleanedHeader);
        const metricPhrase = colFy
          ? `the total in ${colFy.label}`
          : isGenericTotal
            ? cleanedHeader.toLowerCase() === 'cumulative'
              ? 'the cumulative total'
              : 'the total'
            : cleanedHeader
              ? `total ${cleanedHeader.toLowerCase()}`
              : 'the total';
        const periodSuffix =
          colFy || dataPeriod === 'Data period not clearly specified' ? '' : ` (${dataPeriod})`;

        if (denom > 0 && top.value <= denom) {
          const topShare = (top.value / denom) * 100;
          if (topShare >= 10 && topShare < 99.5) {
            pushIdea(
              `share-${top.label}-${c}`,
              `${top.label} accounts for ${topShare.toFixed(1)}% of ${metricPhrase} (${formatNumCompact(top.value)} of ${formatNumCompact(denom)})${periodSuffix}`,
            );
          }

          if (entries.length >= 8 && ideas.length < 3) {
            const top5Sum = sorted.slice(0, 5).reduce((s, e) => s + e.value, 0);
            const top5Share = (top5Sum / denom) * 100;
            if (top5Share >= 35 && top5Share < 99.5) {
              pushIdea(
                `top5-${c}`,
                `Top 5 entries account for ${top5Share.toFixed(1)}% of ${metricPhrase}${periodSuffix}`,
              );
            }
          }
        }

        if (nonZeroSorted.length >= 4 && ideas.length < 3) {
          const lowest = nonZeroSorted[nonZeroSorted.length - 1];
          if (top.value > lowest.value * 2 && lowest.value > 0) {
            const compMetric = colFy
              ? `figures in ${colFy.label}`
              : isGenericTotal
                ? cleanedHeader.toLowerCase() === 'cumulative'
                  ? 'cumulative figures'
                  : 'reported figures'
                : cleanedHeader
                  ? cleanedHeader.toLowerCase()
                  : 'reported figures';
            pushIdea(
              `gap-${top.label}-${lowest.label}`,
              `${top.label} (${formatNumCompact(top.value)}) reports higher ${compMetric} than ${lowest.label} (${formatNumCompact(lowest.value)})${periodSuffix}`,
            );
          }
        }

        break; // Avoid spamming multiple angles from duplicate columns of same table
      }
    }
  }

  if (ideas.length === 0) {
    return ['Further data analysis required.'];
  }
  return ideas.slice(0, 3);
}

/**
 * Produces concise, accurate 2-3 sentence newsroom Document Notes in simple English.
 * Never includes Devanagari boilerplate, garbled middle-dots, or unverified numbers.
 */
function buildDocumentNotes(
  record: QuestionRecord,
  fullText: string,
  tables: ExtractedTable[],
  computed: ComputedRichness,
  caveats: string[],
): string {
  const ministryName = toTitleCaseMinistry(record.ministry);
  const subjectClean = normalizeWhitespace(record.subject).replace(/\.+$/, '');

  // Dimensions detected directly from actual document content
  const dims: string[] = [];
  if (/\b(?:state[- ]?wise|state\/ut|states?\s*(?:and|&|\/)\s*uts?)\b/i.test(fullText) || computed.stateOrDistrictCount >= 4) {
    dims.push('state-wise');
  }
  if (/\b(?:district[- ]?wise|aspirational districts?)\b/i.test(fullText)) {
    dims.push('district-wise');
  }
  if (/\b(?:category[- ]?wise|sector[- ]?wise|gender[- ]?wise|scheme[- ]?wise|age[- ]?(?:group|wise))\b/i.test(fullText)) {
    dims.push('category-wise');
  }
  if (computed.yearMentionCount >= 2 || /\byear[- ]?wise\b/i.test(fullText)) {
    dims.push('year-wise');
  }

  const dimPhrase =
    dims.length > 0 ? `, including ${dims.join(', ')} details` : '';

  const totalRows = tables.reduce((s, t) => s + t.rowCount, 0);
  const s1 =
    tables.length > 0
      ? `Ministry of ${ministryName} reply on ${subjectClean}, containing ${tables.length} table${tables.length === 1 ? '' : 's'} (${totalRows.toLocaleString('en-IN')} rows)${dimPhrase}.`
      : computed.outsideTableNumericCount > 0
        ? `Ministry of ${ministryName} reply on ${subjectClean}, with no tables and ${computed.outsideTableNumericCount.toLocaleString('en-IN')} statistical figures reported in prose${dimPhrase}.`
        : `Ministry of ${ministryName} reply on ${subjectClean}, mainly narrative in nature with no structured tables.`;

  const periodSentence =
    computed.dataPeriod !== 'Data period not clearly specified'
      ? `Data covers ${computed.dataPeriod}.`
      : 'Data period not clearly specified.';

  const extras: string[] = [];
  if (computed.currencyCount >= 2) extras.push('includes financial/budget figures');
  if (computed.percentageCount >= 2) extras.push(`reports ${computed.percentageCount} percentage indicators`);
  if (computed.outsideTableNumericCount >= 10 && tables.length > 0) {
    extras.push(`includes ${computed.outsideTableNumericCount.toLocaleString('en-IN')} figures outside tables`);
  }

  const s2 =
    extras.length > 0
      ? `${periodSentence} It ${extras.join(' and ')}.`
      : periodSentence;

  let s3 = '';
  if (caveats.some((c) => /being collected/i.test(c))) {
    s3 = ' Note: Some information is still being collected.';
  } else if (caveats.some((c) => /not maintained centrally/i.test(c))) {
    s3 = ' Note: Specific data is not maintained centrally.';
  } else if (caveats.some((c) => /provisional/i.test(c))) {
    s3 = ' Note: Reported figures are provisional.';
  }

  return normalizeWhitespace(`${s1} ${s2}${s3}`);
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
  const analysisSource: AnalysisSource = kind === 'docx' ? 'local_docx' : 'local_pdf';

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

  const computed = computeDataRichnessScore({
    tables,
    newsroomSummary: '',
    questionSummary: record.questionText || record.subject,
    storyAngles: [],
    keyFigures,
    subjectHint: record.subject,
    sittingDateHint: record.sittingDate,
    dataGapsAndCaveats,
    rawTextHint: fullText,
  });

  const newsroomSummary = buildDocumentNotes(record, fullText, tables, computed, dataGapsAndCaveats);
  const storyAngles = extractVerifiedStoryIdeas(tables, computed.dataPeriod);
  const questionSummary = record.questionText
    ? normalizeWhitespace(record.questionText).slice(0, 280)
    : `Question regarding "${normalizeWhitespace(record.subject)}" directed to ${toTitleCaseMinistry(record.ministry)}.`;

  return {
    ...computed,
    researchNotes: newsroomSummary,
    analysisSource,
    extractedTables: tables,
    questionSummary,
    newsroomSummary,
    // Keep official subject intact
    suggestedHeadline: normalizeWhitespace(record.subject),
    storyAngles,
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
    subjectHint: record.subject,
    sittingDateHint: record.sittingDate,
    dataGapsAndCaveats,
    rawTextHint: fullText,
  });
  const newsroomSummary = buildDocumentNotes(record, fullText, [], computed, dataGapsAndCaveats);
  const storyAngles = ['Further data analysis required.'];

  return {
    ...computed,
    researchNotes: newsroomSummary,
    analysisSource: 'local_text',
    extractedTables: [],
    questionSummary: record.questionText ? normalizeWhitespace(record.questionText).slice(0, 280) : normalizeWhitespace(record.subject),
    newsroomSummary,
    suggestedHeadline: normalizeWhitespace(record.subject),
    storyAngles,
    keyFigures,
    dataGapsAndCaveats,
    analyzedAt: new Date().toISOString(),
  };
}
