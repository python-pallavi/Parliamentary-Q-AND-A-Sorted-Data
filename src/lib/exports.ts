import { formatContentCategory } from './scoring.ts';
import type { ExtractedTable, QuestionRecord } from '../types/parliament.ts';

function sanitizeSpreadsheetCell(raw: string): string {
  const value = String(raw ?? '');
  const isPureNumber = /^-?\d[\d,]*(\.\d+)?%?$/.test(value.trim());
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
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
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

function formatSourceLabel(source?: string): string {
  if (source === 'gemini_ai') return 'AI Brief';
  if (source === 'local_docx') return 'Official DOCX';
  if (source === 'local_pdf') return 'Official PDF';
  if (source === 'local_text') return 'Portal Text';
  return 'Pending';
}

/**
 * Intentionally omits these 6 internal scoring/counter columns per user request:
 * - Composite Score
 * - Table Score (55)
 * - Numeric Score (45)
 * - Numeric Figures
 * - Percentages
 * - Currency Mentions
 */
const SHEET_HEADERS = [
  'Rank',
  'House',
  'Session',
  'Question No',
  'Type',
  'Sitting Date',
  'Ministry',
  'Subject',
  'Asked By',
  'Category',
  'Tables Found',
  'Total Table Rows',
  'Total Table Cells',
  'Suggested Headline',
  'Newsroom Summary',
  'Story Angles',
  'Status',
  'Failure Reason',
  'Document Source',
  'Official PDF URL',
];

function recordToSheetRow(r: QuestionRecord, idx: number): string[] {
  return [
    String(idx + 1),
    r.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha',
    r.sessionLabel,
    r.questionNumber,
    r.questionType,
    r.sittingDate,
    r.ministry,
    r.subject,
    r.askedBy.join('; '),
    r.analysis ? formatContentCategory(r.analysis.contentCategory) : '',
    r.analysis ? String(r.analysis.tableCount) : '',
    r.analysis ? String(r.analysis.totalTableRows) : '',
    r.analysis ? String(r.analysis.totalTableCells) : '',
    r.analysis?.suggestedHeadline || '',
    r.analysis?.newsroomSummary || '',
    r.analysis?.storyAngles?.join(' | ') || '',
    r.status === 'analyzed' ? 'Analyzed' : r.status === 'failed' ? 'Failed' : r.status,
    r.errorMessage || '',
    formatSourceLabel(r.analysis?.analysisSource),
    r.pdfUrl || r.portalUrl,
  ];
}

export function buildRankedReportCsv(records: QuestionRecord[]): string {
  return [
    SHEET_HEADERS.map(escapeCsvCell).join(','),
    ...records.map((r, idx) => recordToSheetRow(r, idx).map(escapeCsvCell).join(',')),
  ].join('\r\n');
}

export function buildGoogleSheetsTsv(records: QuestionRecord[]): string {
  const clean = (cell: string) =>
    sanitizeSpreadsheetCell(cell).replace(/[\t\r\n]+/g, ' ').trim();
  return [
    SHEET_HEADERS.map(clean).join('\t'),
    ...records.map((r, idx) => recordToSheetRow(r, idx).map(clean).join('\t')),
  ].join('\n');
}

export function buildRankedReportMarkdown(
  records: QuestionRecord[],
  reportTitle: string,
): string {
  const generated = new Date().toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const analyzed = records.filter((r) => Boolean(r.analysis));
  const dataRich = analyzed.filter((r) => r.analysis?.contentCategory === 'data_rich').length;
  const mixed = analyzed.filter((r) => r.analysis?.contentCategory === 'mixed').length;
  const theoryHeavy = analyzed.filter((r) => r.analysis?.contentCategory === 'theory_heavy').length;
  const failed = records.filter((r) => r.status === 'failed').length;
  const totalTables = analyzed.reduce((sum, r) => sum + (r.analysis?.tableCount || 0), 0);

  const lines: string[] = [
    `# ${reportTitle}`,
    '',
    `Generated: ${generated} · Total questions: ${records.length} · Analyzed: ${analyzed.length} · Data-rich: ${dataRich} · Mixed: ${mixed} · Theory-heavy: ${theoryHeavy} · Failed: ${failed} · Tables found: ${totalTables}`,
    '',
    '---',
    '',
  ];

  records.forEach((r, idx) => {
    const houseName = r.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha';
    lines.push(`## ${idx + 1}. ${r.analysis?.suggestedHeadline || r.subject}`);
    lines.push('');
    lines.push(
      `**${houseName}** · ${r.sessionLabel} · Q. ${r.questionNumber} (${r.questionType}) · ${r.sittingDate} · ${r.ministry}`,
    );
    if (r.askedBy.length > 0) {
      lines.push(`Asked by: ${r.askedBy.join(', ')}`);
    }
    if (r.analysis) {
      lines.push(
        `Category: **${formatContentCategory(r.analysis.contentCategory)}** · Tables: ${r.analysis.tableCount} (${r.analysis.totalTableRows} rows) · Source: ${formatSourceLabel(r.analysis.analysisSource)}`,
      );
      lines.push('');
      lines.push(r.analysis.newsroomSummary);

      if (r.analysis.keyFigures.length > 0) {
        lines.push('');
        lines.push('**Key figures**');
        for (const fig of r.analysis.keyFigures) {
          const val = fig.unit ? `${fig.value} ${fig.unit}` : fig.value;
          lines.push(`- ${fig.label}: **${val}**${fig.context ? ` — ${fig.context}` : ''}`);
        }
      }

      if (r.analysis.storyAngles.length > 0) {
        lines.push('');
        lines.push('**Story angles**');
        for (const angle of r.analysis.storyAngles) {
          lines.push(`- ${angle}`);
        }
      }

      if (r.analysis.dataGapsAndCaveats.length > 0) {
        lines.push('');
        lines.push('**Data gaps & caveats**');
        for (const gap of r.analysis.dataGapsAndCaveats) {
          lines.push(`- ${gap}`);
        }
      }

      if (r.analysis.extractedTables.length > 0) {
        lines.push('');
        lines.push(`**Extracted tables (${r.analysis.extractedTables.length})**`);
        for (const t of r.analysis.extractedTables) {
          lines.push('');
          lines.push(`*${t.title}*${t.unitNote ? ` (${t.unitNote})` : ''}`);
          if (t.headers.length > 0) {
            lines.push(`| ${t.headers.map((h) => h.replace(/\|/g, '\\|')).join(' | ')} |`);
            lines.push(`| ${t.headers.map(() => '---').join(' | ')} |`);
          }
          for (const row of t.rows.slice(0, 12)) {
            lines.push(`| ${row.map((c) => String(c).replace(/\|/g, '\\|')).join(' | ')} |`);
          }
          if (t.rows.length > 12) {
            lines.push(`_… ${t.rows.length - 12} more rows available in CSV download._`);
          }
        }
      }
    } else if (r.errorMessage) {
      lines.push('');
      lines.push(`Failed: ${r.errorMessage}`);
    }

    if (r.pdfUrl) {
      lines.push('');
      lines.push(`Official document: ${r.pdfUrl}`);
    }
    lines.push('');
    lines.push('---');
    lines.push('');
  });

  return lines.join('\n');
}

export function buildAllTablesBundleCsv(records: QuestionRecord[]): string {
  const lines: string[] = [];
  for (const r of records) {
    const tables = r.analysis?.extractedTables || [];
    tables.forEach((t, idx) => {
      lines.push(
        `# ${r.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha'} Q.${r.questionNumber} (${r.sittingDate}) - ${r.ministry} - Table ${idx + 1}: ${t.title}`.replace(
          /[\r\n]+/g,
          ' ',
        ),
      );
      lines.push(tableToCsv(t));
      lines.push('');
    });
  }
  return lines.join('\r\n');
}
