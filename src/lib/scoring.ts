import type {
  ContentCategory,
  ExtractedTable,
  KeyFigure,
  ScoreBreakdownItem,
} from '../types/parliament.ts';

export interface RawNumericSignals {
  tables: ExtractedTable[];
  newsroomSummary: string;
  questionSummary: string;
  storyAngles: string[];
  keyFigures: KeyFigure[];
  rawTextHint?: string;
  modelNumericCount?: number;
  modelPercentageCount?: number;
  modelCurrencyCount?: number;
  modelYearCount?: number;
  hasMultiYearOrRegionalBreakdown?: boolean;
}

export interface ComputedRichness {
  contentCategory: ContentCategory;
  numericTokenCount: number;
  percentageCount: number;
  currencyCount: number;
  yearMentionCount: number;
  tableCount: number;
  totalTableRows: number;
  totalTableCells: number;
  maxTableColumns: number;
  hasMultiYearOrRegionalBreakdown: boolean;
  numericDensityScore: number;
  tableRichnessScore: number;
  compositeScore: number;
  scoreBreakdown: ScoreBreakdownItem[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function formatContentCategory(cat: ContentCategory): string {
  if (cat === 'data_rich') return 'Data-rich';
  if (cat === 'mixed') return 'Mixed';
  return 'Theory-heavy';
}

export function classifyDocumentContent(metrics: {
  tableCount: number;
  totalTableRows: number;
  totalTableCells: number;
  numericTokenCount: number;
  percentageCount: number;
  currencyCount: number;
  compositeScore: number;
}): ContentCategory {
  if (
    (metrics.tableCount >= 1 && metrics.totalTableRows >= 3) ||
    metrics.tableCount >= 2 ||
    metrics.totalTableCells >= 24 ||
    metrics.numericTokenCount >= 45 ||
    (metrics.percentageCount + metrics.currencyCount >= 6 && metrics.numericTokenCount >= 20) ||
    metrics.compositeScore >= 52
  ) {
    return 'data_rich';
  }
  if (
    metrics.tableCount >= 1 ||
    metrics.numericTokenCount >= 10 ||
    metrics.percentageCount + metrics.currencyCount >= 2 ||
    metrics.compositeScore >= 24
  ) {
    return 'mixed';
  }
  return 'theory_heavy';
}

/**
 * Deterministic scoring focused strictly on Embedded Tables (55 pts) and Numerical Density (45 pts).
 * Cross-checks extracted table cell contents directly so scores stay reproducible across sessions.
 */
export function computeDataRichnessScore(input: RawNumericSignals): ComputedRichness {
  const safeTables = Array.isArray(input.tables) ? input.tables : [];
  const tableCount = safeTables.length;

  let totalTableRows = 0;
  let totalTableCells = 0;
  let maxTableColumns = 0;
  let tableNumericCells = 0;
  const tableTextParts: string[] = [];

  for (const table of safeTables) {
    const rows = Array.isArray(table.rows) ? table.rows : [];
    const cols = Math.max(
      Array.isArray(table.headers) ? table.headers.length : 0,
      ...rows.map((r) => (Array.isArray(r) ? r.length : 0)),
      0,
    );
    totalTableRows += rows.length;
    if (cols > maxTableColumns) maxTableColumns = cols;
    tableTextParts.push(table.title || '');
    if (Array.isArray(table.headers)) tableTextParts.push(table.headers.join(' '));
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      for (const cell of row) {
        const text = String(cell ?? '').trim();
        if (!text) continue;
        totalTableCells += 1;
        tableTextParts.push(text);
        if (/\d/.test(text) && !/^(sl\.?\s*no\.?|s\.?\s*no\.?)$/i.test(text)) {
          tableNumericCells += 1;
        }
      }
    }
  }

  // Count from actual full raw text when available, plus table cells and extracted summary
  const combinedCorpus = input.rawTextHint
    ? `${input.rawTextHint} ${tableTextParts.join(' ')}`
    : [
        tableTextParts.join(' '),
        input.newsroomSummary || '',
        input.questionSummary || '',
        ...(input.keyFigures || []).map((k) => `${k.label} ${k.value} ${k.unit ?? ''}`),
      ].join(' ');

  const detectedNumericTokens = (combinedCorpus.match(/\b\d[\d,]*(\.\d+)?\b/g) || []).length;
  const detectedPercentages = (combinedCorpus.match(/\b\d+(?:\.\d+)?\s*%/g) || []).length;
  const detectedCurrency = (
    combinedCorpus.match(/(?:[₹$]|\b(?:rs\.?|inr|crore|crores|cr\.|lakh|lakhs|billion|million|usd)\b)/gi) ||
    []
  ).length;
  const uniqueYears = new Set(combinedCorpus.match(/\b(19|20)\d{2}\b/g) || []);
  const detectedYearMentions = uniqueYears.size;

  const numericTokenCount = Math.max(detectedNumericTokens, tableNumericCells, input.modelNumericCount || 0);
  const percentageCount = Math.max(detectedPercentages, input.modelPercentageCount || 0);
  const currencyCount = Math.max(detectedCurrency, input.modelCurrencyCount || 0);
  const yearMentionCount = Math.max(detectedYearMentions, input.modelYearCount || 0);

  const hasMultiYearOrRegionalBreakdown = Boolean(
    input.hasMultiYearOrRegionalBreakdown ||
      (tableCount > 0 && (maxTableColumns >= 3 || totalTableRows >= 5) && yearMentionCount >= 2) ||
      (tableCount > 0 && totalTableRows >= 10),
  );

  // Embedded Tables component (55 pts max)
  const tablePresencePts = tableCount > 0 ? clamp(10 + (tableCount - 1) * 5, 0, 20) : 0;
  const tableVolumePts =
    totalTableCells > 0 ? clamp(Math.log10(totalTableCells + 1) * 11, 0, 22) : 0;
  const tableStructurePts =
    tableCount > 0
      ? clamp((maxTableColumns >= 3 ? 6 : 3) + (hasMultiYearOrRegionalBreakdown ? 7 : 0), 0, 13)
      : 0;
  const tableRichnessScore = round1(clamp(tablePresencePts + tableVolumePts + tableStructurePts, 0, 55));

  // Numerical Density component (45 pts max)
  const numericVolumePts =
    numericTokenCount > 0 ? clamp(Math.log10(numericTokenCount + 1) * 11.5, 0, 25) : 0;
  const fiscalPctPts = clamp(percentageCount * 1.4 + currencyCount * 1.0, 0, 12);
  const timeSeriesPts = clamp(yearMentionCount * 1.6, 0, 8);
  const numericDensityScore = round1(clamp(numericVolumePts + fiscalPctPts + timeSeriesPts, 0, 45));

  const compositeScore = round1(clamp(tableRichnessScore + numericDensityScore, 0, 100));

  const contentCategory = classifyDocumentContent({
    tableCount,
    totalTableRows,
    totalTableCells,
    numericTokenCount,
    percentageCount,
    currencyCount,
    compositeScore,
  });

  const scoreBreakdown: ScoreBreakdownItem[] = [
    {
      category: 'tables',
      label: 'Embedded tables found',
      count: tableCount,
      points: round1(tablePresencePts),
      maxPoints: 20,
      detail: tableCount === 0 ? 'No structured tables detected' : `${tableCount} annexure or inline table${tableCount === 1 ? '' : 's'}`,
    },
    {
      category: 'tables',
      label: 'Table cell volume',
      count: totalTableCells,
      points: round1(tableVolumePts),
      maxPoints: 22,
      detail: `${totalTableRows} rows · ${totalTableCells} non-empty cells`,
    },
    {
      category: 'tables',
      label: 'Multi-dimensional structure',
      count: maxTableColumns,
      points: round1(tableStructurePts),
      maxPoints: 13,
      detail: hasMultiYearOrRegionalBreakdown
        ? `Up to ${maxTableColumns} columns with regional or multi-year breakdown`
        : tableCount > 0
          ? `Up to ${maxTableColumns} columns`
          : 'Requires at least one table',
    },
    {
      category: 'numbers',
      label: 'Quantitative figures',
      count: numericTokenCount,
      points: round1(numericVolumePts),
      maxPoints: 25,
      detail: `${numericTokenCount} figures counted (${tableNumericCells} inside tables)`,
    },
    {
      category: 'numbers',
      label: 'Percentages & monetary values',
      count: percentageCount + currencyCount,
      points: round1(fiscalPctPts),
      maxPoints: 12,
      detail: `${percentageCount} percentage · ${currencyCount} currency/unit references`,
    },
    {
      category: 'numbers',
      label: 'Time-series year coverage',
      count: yearMentionCount,
      points: round1(timeSeriesPts),
      maxPoints: 8,
      detail: `${yearMentionCount} distinct calendar/fiscal year references`,
    },
  ];

  return {
    contentCategory,
    numericTokenCount,
    percentageCount,
    currencyCount,
    yearMentionCount,
    tableCount,
    totalTableRows,
    totalTableCells,
    maxTableColumns,
    hasMultiYearOrRegionalBreakdown,
    numericDensityScore,
    tableRichnessScore,
    compositeScore,
    scoreBreakdown,
  };
}
