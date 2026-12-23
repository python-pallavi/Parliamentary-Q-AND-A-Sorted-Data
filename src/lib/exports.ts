import * as XLSX from 'xlsx';
import { formatContentCategory, sortRecordsByDataRichness } from './scoring.ts';
import type { ExtractedTable, QuestionRecord } from '../types/parliament.ts';

/**
 * Normalizes exported cell text to clean UTF-8 without garbled mojibake characters
 * (such as "Â·") while preserving genuine Indian names, currency, and punctuation.
 */
function normalizeExportText(raw: string): string {
  return String(raw ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/Â·/g, '; ')
    .replace(/·/g, '; ')
    .replace(/â€¢/g, '; ')
    .replace(/â€“/g, '-')
    .replace(/â€”/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function sanitizeSpreadsheetCell(raw: string): string {
  const value = normalizeExportText(raw);
  const isPureNumber = /^-?\d[\d,]*(\.\d+)?%?$/.test(value);
  if (!isPureNumber && /^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function escapeCsvCell(raw: string): string {
  const safe = sanitizeSpreadsheetCell(raw);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function slugifyFilename(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'parliament-export'
  );
}

export function tableToCsv(table: ExtractedTable): string {
  const lines: string[] = [];
  if (table.headers && table.headers.length > 0) {
    lines.push(table.headers.map((h) => escapeCsvCell(h)).join(','));
  }
  for (const row of table.rows || []) {
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(','));
  }
  return lines.join('\r\n');
}

export function tableToTsv(table: ExtractedTable): string {
  const clean = (cell: string) =>
    sanitizeSpreadsheetCell(cell).replace(/[\t\r\n]+/g, ' ').trim();
  const lines: string[] = [];
  if (table.headers && table.headers.length > 0) {
    lines.push(table.headers.map(clean).join('\t'));
  }
  for (const row of table.rows || []) {
    lines.push(row.map(clean).join('\t'));
  }
  return lines.join('\n');
}

export function triggerFileDownload(content: string, filename: string, mimeType: string): void {
  // Prepend UTF-8 BOM (\uFEFF) for CSV downloads so Excel opens UTF-8 cleanly without "Â·" mojibake
  const payload = mimeType.includes('csv') && !content.startsWith('\uFEFF') ? `\uFEFF${content}` : content;
  const blob = new Blob([payload], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadTableCsv(table: ExtractedTable, question: QuestionRecord, index: number): void {
  const csv = tableToCsv(table);
  const fname = `${question.house.toLowerCase()}-q${slugifyFilename(question.questionNumber)}-t${index + 1}-${slugifyFilename(table.title)}.csv`;
  triggerFileDownload(csv, fname, 'text/csv');
}

function getSafeDocUrl(r: QuestionRecord): string {
  const candidate = r.pdfUrl || r.docUrl || r.portalUrl || '';
  try {
    const u = new URL(candidate);
    return u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

function formatQuestionDateDDMMYYYY(raw: string): string {
  const cleaned = normalizeExportText(raw);
  const parts = cleaned.split(/[./-]/);
  if (parts.length === 3) {
    if (parts[0].length === 4) {
      return `${parts[2].padStart(2, '0')}.${parts[1].padStart(2, '0')}.${parts[0]}`;
    }
    if (parts[2].length === 4) {
      return `${parts[0].padStart(2, '0')}.${parts[1].padStart(2, '0')}.${parts[2]}`;
    }
  }
  return cleaned;
}

function formatSessionWithYear(r: QuestionRecord): string {
  const yearSuffix = r.sessionYear ? ` (${r.sessionYear})` : '';
  if (r.house === 'LS') {
    const termPart = r.termNumber ? `${r.termNumber}th Lok Sabha, ` : '';
    return `${termPart}Session ${r.sessionNumber}${yearSuffix}`;
  }
  return `Session ${r.sessionNumber}${yearSuffix}`;
}

function formatMinistryOfficial(raw: string): string {
  const cleaned = normalizeExportText(raw);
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

function formatDocumentNotes(r: QuestionRecord): string {
  if (r.analysis?.newsroomSummary) {
    return normalizeExportText(r.analysis.newsroomSummary);
  }
  if (r.analysis?.researchNotes) {
    return normalizeExportText(r.analysis.researchNotes);
  }
  if (r.status === 'failed') {
    return normalizeExportText(
      `Document could not be analyzed automatically. Reason: ${r.errorMessage || 'Unavailable on portal.'}`,
    );
  }
  return 'Document analysis pending.';
}

function formatStoryIdeas(r: QuestionRecord): string {
  const angles = (r.analysis?.storyAngles || [])
    .map((a) => normalizeExportText(a))
    .filter(
      (a) =>
        a.length > 0 &&
        !/enhance with ai brief/i.test(a) &&
        !/click\s+"enhance/i.test(a),
    );
  if (angles.length === 0) {
    return 'Further data analysis required.';
  }
  return angles.slice(0, 3).join('; ');
}

/**
 * EXACT 10 required columns in the exact order specified for CSV, Excel (.xlsx),
 * and Google Sheets exports.
 * All rows are ALWAYS sorted descending by Data Richness Score (highest first).
 */
export const SHEET_HEADERS = [
  'Question Date',
  'Question Asked By',
  'Ministry',
  'Headline',
  'Document Notes',
  'Data Story Ideas / Possible Headlines',
  'PDF / Document Link',
  'House',
  'Session',
  'Tables Found',
];

function recordToSheetRow(r: QuestionRecord): string[] {
  return [
    formatQuestionDateDDMMYYYY(r.sittingDate),
    r.askedBy.map(normalizeExportText).filter(Boolean).join('; '),
    formatMinistryOfficial(r.ministry),
    // Keep exact official question subject/headline from sansad.in
    normalizeExportText(r.subject),
    formatDocumentNotes(r),
    formatStoryIdeas(r),
    getSafeDocUrl(r),
    r.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha',
    formatSessionWithYear(r),
    String(r.analysis ? r.analysis.tableCount : 0),
  ];
}

function sortCopy(records: QuestionRecord[]): QuestionRecord[] {
  return [...records].sort(sortRecordsByDataRichness);
}

export function buildRankedReportCsv(records: QuestionRecord[]): string {
  const sorted = sortCopy(records);
  return [
    SHEET_HEADERS.map(escapeCsvCell).join(','),
    ...sorted.map((r) => recordToSheetRow(r).map(escapeCsvCell).join(',')),
  ].join('\r\n');
}

export function buildGoogleSheetsTsv(records: QuestionRecord[]): string {
  const sorted = sortCopy(records);
  const clean = (cell: string) =>
    sanitizeSpreadsheetCell(cell).replace(/[\t\r\n]+/g, ' ').trim();
  return [
    SHEET_HEADERS.map(clean).join('\t'),
    ...sorted.map((r) => recordToSheetRow(r).map(clean).join('\t')),
  ].join('\n');
}

/**
 * Generates a real Excel workbook (.xlsx) strictly sorted descending by Data Richness Score
 * with the exact 10 columns, typed numeric Tables Found, and clickable official hyperlinks.
 */
export function buildRankedReportExcelBuffer(
  records: QuestionRecord[],
  sheetName = 'Parliamentary Research',
): ArrayBuffer {
  const sorted = sortCopy(records);
  const rows: Array<Array<string | number>> = [SHEET_HEADERS];

  sorted.forEach((r) => {
    const docUrl = getSafeDocUrl(r);
    rows.push([
      sanitizeSpreadsheetCell(formatQuestionDateDDMMYYYY(r.sittingDate)),
      sanitizeSpreadsheetCell(r.askedBy.map(normalizeExportText).filter(Boolean).join('; ')),
      sanitizeSpreadsheetCell(formatMinistryOfficial(r.ministry)),
      sanitizeSpreadsheetCell(normalizeExportText(r.subject)),
      sanitizeSpreadsheetCell(formatDocumentNotes(r)),
      sanitizeSpreadsheetCell(formatStoryIdeas(r)),
      docUrl,
      r.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha',
      sanitizeSpreadsheetCell(formatSessionWithYear(r)),
      r.analysis ? r.analysis.tableCount : 0,
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 14 }, // Question Date
    { wch: 30 }, // Question Asked By
    { wch: 28 }, // Ministry
    { wch: 42 }, // Headline
    { wch: 58 }, // Document Notes
    { wch: 56 }, // Data Story Ideas / Possible Headlines
    { wch: 44 }, // PDF / Document Link
    { wch: 14 }, // House
    { wch: 26 }, // Session
    { wch: 13 }, // Tables Found
  ];

  // Attach clickable hyperlinks to PDF / Document Link column (col index 6 -> 'G')
  sorted.forEach((r, idx) => {
    const url = getSafeDocUrl(r);
    if (!url) return;
    const cellAddr = XLSX.utils.encode_cell({ r: idx + 1, c: 6 });
    if (ws[cellAddr]) {
      ws[cellAddr].l = { Target: url };
    }
  });

  const wb = XLSX.utils.book_new();
  const safeSheet =
    sheetName.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31).trim() || 'Parliamentary Research';
  XLSX.utils.book_append_sheet(wb, ws, safeSheet);

  return XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
}

export function downloadRankedReportExcel(
  records: QuestionRecord[],
  reportTitle: string,
): void {
  const bytes = buildRankedReportExcelBuffer(records, 'Parliamentary Research');
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slugifyFilename(reportTitle)}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildRankedReportMarkdown(
  records: QuestionRecord[],
  reportTitle: string,
): string {
  const sorted = sortCopy(records);
  const generated = new Date().toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const analyzed = sorted.filter((r) => Boolean(r.analysis));
  const dataRich = analyzed.filter((r) => r.analysis?.contentCategory === 'data_rich').length;
  const mixed = analyzed.filter((r) => r.analysis?.contentCategory === 'mixed').length;
  const theoryHeavy = analyzed.filter((r) => r.analysis?.contentCategory === 'theory_heavy').length;
  const failed = sorted.filter((r) => r.status === 'failed').length;
  const totalTables = analyzed.reduce((sum, r) => sum + (r.analysis?.tableCount || 0), 0);

  const lines: string[] = [
    `# ${reportTitle}`,
    '',
    `Generated: ${generated} | Sorted descending by Data Richness Score | Total: ${sorted.length} | Analyzed: ${analyzed.length} | Data-rich: ${dataRich} | Mixed: ${mixed} | Theory-heavy: ${theoryHeavy} | Failed: ${failed} | Tables: ${totalTables}`,
    '',
    '---',
    '',
  ];

  sorted.forEach((r, idx) => {
    const houseName = r.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha';
    lines.push(`## ${idx + 1}. ${normalizeExportText(r.subject)}`);
    lines.push('');
    lines.push(
      `**${houseName}** | ${formatSessionWithYear(r)} | Q. ${r.questionNumber} (${r.questionType}) | ${formatQuestionDateDDMMYYYY(r.sittingDate)} | ${formatMinistryOfficial(r.ministry)}`,
    );
    if (r.askedBy.length > 0) {
      lines.push(`Question Asked By: ${r.askedBy.map(normalizeExportText).join('; ')}`);
    }
    if (r.analysis) {
      lines.push(
        `Classification: **${formatContentCategory(r.analysis.contentCategory)}** | Tables Found: ${r.analysis.tableCount} | Period: ${normalizeExportText(r.analysis.dataPeriod)}`,
      );
      lines.push('');
      lines.push(`**Document Notes:** ${formatDocumentNotes(r)}`);
      lines.push('');
      lines.push(`**Data Story Ideas / Possible Headlines:** ${formatStoryIdeas(r)}`);

      if (r.analysis.extractedTables.length > 0) {
        lines.push('');
        lines.push(`**Extracted tables (${r.analysis.extractedTables.length})**`);
        for (const t of r.analysis.extractedTables) {
          lines.push('');
          lines.push(`*${normalizeExportText(t.title)}*${t.unitNote ? ` (${normalizeExportText(t.unitNote)})` : ''}`);
          if (t.headers.length > 0) {
            lines.push(`| ${t.headers.map((h) => normalizeExportText(h).replace(/\|/g, '\\|')).join(' | ')} |`);
            lines.push(`| ${t.headers.map(() => '---').join(' | ')} |`);
          }
          for (const row of t.rows.slice(0, 12)) {
            lines.push(`| ${row.map((c) => normalizeExportText(c).replace(/\|/g, '\\|')).join(' | ')} |`);
          }
          if (t.rows.length > 12) {
            lines.push(`_... ${t.rows.length - 12} more rows available in CSV download._`);
          }
        }
      }
    } else if (r.errorMessage) {
      lines.push('');
      lines.push(`Failed: ${normalizeExportText(r.errorMessage)}`);
    }

    const docUrl = getSafeDocUrl(r);
    if (docUrl) {
      lines.push('');
      lines.push(`Official document: ${docUrl}`);
    }
    lines.push('');
    lines.push('---');
    lines.push('');
  });

  return lines.join('\n');
}

export function buildAllTablesBundleCsv(records: QuestionRecord[]): string {
  const sorted = sortCopy(records);
  const lines: string[] = [];
  sorted.forEach((r, rankIdx) => {
    const tables = r.analysis?.extractedTables || [];
    tables.forEach((t, idx) => {
      lines.push(
        `# Rank ${rankIdx + 1} | ${r.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha'} Q.${r.questionNumber} (${formatQuestionDateDDMMYYYY(r.sittingDate)}) - ${formatMinistryOfficial(r.ministry)} - Table ${idx + 1}: ${normalizeExportText(t.title)}`.replace(
          /[\r\n]+/g,
          ' ',
        ),
      );
      lines.push(tableToCsv(t));
      lines.push('');
    });
  });
  return lines.join('\r\n');
}
