import type {
  ContentCategory,
  DataRichnessAnalysis,
  ExtractedTable,
  KeyFigure,
  QuestionRecord,
  ScoreBreakdownItem,
} from '../types/parliament.ts';

export const SCORING_VERSION = 2;

export interface RawNumericSignals {
  tables: ExtractedTable[];
  newsroomSummary: string;
  questionSummary: string;
  storyAngles: string[];
  keyFigures: KeyFigure[];
  rawTextHint?: string;
  subjectHint?: string;
  sittingDateHint?: string;
  dataGapsAndCaveats?: string[];
  modelNumericCount?: number;
  modelPercentageCount?: number;
  modelCurrencyCount?: number;
  modelYearCount?: number;
  hasMultiYearOrRegionalBreakdown?: boolean;
}

export interface ComputedRichness {
  scoringVersion: number;
  contentCategory: ContentCategory;
  numericTokenCount: number;
  outsideTableNumericCount: number;
  percentageCount: number;
  currencyCount: number;
  yearMentionCount: number;
  stateOrDistrictCount: number;
  categoryComparisonCount: number;
  growthDeclineCount: number;
  tableCount: number;
  totalTableRows: number;
  totalTableCells: number;
  maxTableColumns: number;
  hasMultiYearOrRegionalBreakdown: boolean;
  dataPeriod: string;
  researchNotes: string;
  numericDensityScore: number;
  tableRichnessScore: number;
  journalismPotentialScore: number;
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
  outsideTableNumericCount: number;
  percentageCount: number;
  currencyCount: number;
  yearMentionCount: number;
  stateOrDistrictCount: number;
  compositeScore: number;
}): ContentCategory {
  if (
    metrics.compositeScore >= 52 ||
    (metrics.tableCount >= 1 && metrics.totalTableRows >= 4) ||
    metrics.totalTableCells >= 28 ||
    metrics.outsideTableNumericCount >= 35 ||
    (metrics.numericTokenCount >= 40 && (metrics.yearMentionCount >= 2 || metrics.stateOrDistrictCount >= 2))
  ) {
    return 'data_rich';
  }
  if (
    metrics.compositeScore >= 25 ||
    metrics.tableCount >= 1 ||
    metrics.numericTokenCount >= 10 ||
    metrics.outsideTableNumericCount >= 8 ||
    metrics.percentageCount + metrics.currencyCount >= 3 ||
    metrics.yearMentionCount >= 2
  ) {
    return 'mixed';
  }
  return 'theory_heavy';
}

const INDIAN_STATES_AND_UTS = [
  'andhra pradesh',
  'arunachal pradesh',
  'assam',
  'bihar',
  'chhattisgarh',
  'goa',
  'gujarat',
  'haryana',
  'himachal pradesh',
  'jharkhand',
  'karnataka',
  'kerala',
  'madhya pradesh',
  'maharashtra',
  'manipur',
  'meghalaya',
  'mizoram',
  'nagaland',
  'odisha',
  'orissa',
  'punjab',
  'rajasthan',
  'sikkim',
  'tamil nadu',
  'telangana',
  'tripura',
  'uttar pradesh',
  'uttarakhand',
  'west bengal',
  'andaman and nicobar',
  'chandigarh',
  'dadra and nagar haveli',
  'daman and diu',
  'delhi',
  'nct of delhi',
  'jammu and kashmir',
  'jammu & kashmir',
  'ladakh',
  'lakshadweep',
  'puducherry',
  'pondicherry',
];

const STATE_REGEX_LIST = INDIAN_STATES_AND_UTS.map((s) => ({
  name: s,
  re: new RegExp(`\\b${s.replace(/&/g, '(?:&|and)')}\\b`, 'i'),
}));

function stripNoiseBeforeCounting(raw: string): string {
  return raw
    // Remove full dates so DD.MM.YYYY / DD/MM/YYYY don't inflate numeric counts
    .replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g, ' ')
    // Remove list / sub-part markers like (a), (b), (i), 1., 2. at line starts
    .replace(/(?:^|\n)\s*\d{1,3}\.\s+/g, '\n ')
    // Remove boilerplate header numbers like Question No. 123, Page 2 of 5, Starred Question No. 40
    .replace(/\b(?:starred|unstarred)?\s*(?:question|q\.)\s*(?:no\.?|number)\s*[:.]?\s*\d+/gi, ' ')
    .replace(/\bpage\s*\d+\s*(?:of\s*\d+)?/gi, ' ')
    .replace(/\bannexure\s*[-–]?\s*[ivx\d]+/gi, ' ')
    .replace(/\bsection\s*\d+[a-z]?/gi, ' ')
    .replace(/\barticle\s*\d+[a-z]?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function countStatisticalFigures(text: string): number {
  const cleaned = stripNoiseBeforeCounting(text);
  const matches = cleaned.match(/\b\d[\d,]*(?:\.\d+)?\b/g) || [];
  let count = 0;
  for (const tok of matches) {
    const bare = tok.replace(/,/g, '');
    // Skip lone single digits 0-9 unless accompanied by decimal or currency/pct (keeps noise low)
    if (bare.length === 1 && !tok.includes('.')) continue;
    // Skip bare 4-digit years when counting non-year statistical figures
    if (/^(?:19|20)\d{2}$/.test(bare)) continue;
    count += 1;
  }
  return count;
}

function normalizeFyToken(y1: number, rawY2: string): string {
  const y2Short = rawY2.length === 4 ? rawY2.slice(2) : rawY2.padStart(2, '0');
  return `${y1}-${y2Short}`;
}

function extractYearsAndPeriod(
  fullCorpus: string,
  sittingDateHint?: string,
): { years: number[]; fiscalYears: string[]; dataPeriod: string; hasHistoricalPhrase: boolean } {
  const sittingYearMatch = sittingDateHint?.match(/\b(19|20)\d{2}\b/);
  const sittingYear = sittingYearMatch ? Number(sittingYearMatch[0]) : null;
  const maxCurrentYear = Math.max(sittingYear || new Date().getFullYear(), new Date().getFullYear());

  // Strict Indian Financial Year validation: y2 MUST equal y1 + 1 (e.g., 2021-22, 2025-26, 2026-27)
  // NEVER label multi-year spans like 2026-2029 or 2021-2025 as "FY"!
  const fySet = new Set<string>();
  const fyRegex = /\b(?:FY\s*)?((?:19|20)\d{2})\s*[-–/]\s*(\d{2}|(?:19|20)\d{2})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = fyRegex.exec(fullCorpus)) !== null) {
    const y1 = Number(m[1]);
    const y2 = m[2].length === 2 ? Number(String(y1).slice(0, 2) + m[2]) : Number(m[2]);
    if (y1 >= 1950 && y1 <= maxCurrentYear + 1 && y2 === y1 + 1) {
      fySet.add(normalizeFyToken(y1, m[2]));
    }
  }
  const fyMatches = Array.from(fySet).sort((a, b) => Number(a.slice(0, 4)) - Number(b.slice(0, 4)));

  // Exclude sitting-date header noise, standalone DD.MM.YYYY dates, and Act/statute/enactment years
  const cleanedForYears = fullCorpus
    .replace(/\b(?:answered on|to be answered on|dated|date|as on)\s*[:.]?\s*\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/gi, ' ')
    .replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b/g, ' ')
    .replace(
      /\b(?:act|rules?|regulations?|code|amendment|bill|order|constitution|notification|ordinance|circular|guidelines?|manual)\s*(?:,\s*|\s+of\s+|\s+no\.?\s*[\d/a-z-]+\s+of\s+)(?:19|20)\d{2}\b/gi,
      ' ',
    )
    .replace(/\b(?:19|20)\d{2}\s+(?:act|rules?|regulations?|code|amendment|bill|ordinance)\b/gi, ' ')
    .replace(
      /\b(?:enacted|established|launched|founded|constituted|amended|notified|passed|framed|incorporated|registered|set up|formed)\s+(?:in|under|vide|w\.?e\.?f\.?)?\s*(?:19|20)\d{2}\b/gi,
      ' ',
    );

  // Only treat reasonable past/current years as data-coverage years (ignore far-future target dates like 2030/2047 unless alone)
  const rawYears = (cleanedForYears.match(/\b(?:19[5-9]\d|20[0-3]\d)\b/g) || []).map(Number);
  const yearFreq = new Map<number, number>();
  for (const y of rawYears) {
    if (y < 1950 || y > maxCurrentYear + 1) continue;
    yearFreq.set(y, (yearFreq.get(y) || 0) + 1);
  }

  // Filter out solitary sitting-year mention when it only appears once/twice in header boilerplate
  const years = Array.from(yearFreq.keys())
    .filter((y) => {
      if (sittingYear && y === sittingYear && yearFreq.size === 1 && (yearFreq.get(y) || 0) <= 2) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a - b);

  // Also remove far-outlier old historical act/enactment years (e.g. "1956" Act inside a 2021-2025 reply)
  const recentCluster = years.filter((y) => y >= 2000);
  const periodYears = recentCluster.length >= 2 ? recentCluster : years;

  // Exclude far-future scheme horizon FYs (e.g. 2030-31) if normal historical/current FYs exist
  const currentFys = fyMatches.filter((fy) => Number(fy.slice(0, 4)) <= maxCurrentYear);
  const periodFys = currentFys.length >= 1 ? currentFys : fyMatches;

  const hasHistoricalPhrase =
    /\b(?:year[- ]?wise|year[- ]?on[- ]?year|yoy|last (?:two|three|four|five|six|seven|ten|\d+) years|past (?:two|three|four|five|six|seven|ten|\d+) years|previous (?:year|years|financial year|decade)|during the last|since (?:19|20)\d{2}|historical|multi[- ]?year|decade|comparative statement|annual trend|time[- ]?series|financial year)\b/i.test(
      fullCorpus,
    );

  let dataPeriod = 'Data period not clearly specified';
  if (periodFys.length >= 2) {
    dataPeriod = `FY ${periodFys[0]} to FY ${periodFys[periodFys.length - 1]}`;
  } else if (periodFys.length === 1) {
    dataPeriod = `FY ${periodFys[0]}`;
  } else if (periodYears.length >= 2) {
    // Keep reasonable contiguous/nearby calendar year range (avoid huge accidental spans like 1956 to 2026)
    const span = periodYears[periodYears.length - 1] - periodYears[0];
    if (span <= 25) {
      dataPeriod = `${periodYears[0]} to ${periodYears[periodYears.length - 1]}`;
    } else {
      const lastFive = periodYears.slice(-5);
      dataPeriod = `${lastFive[0]} to ${lastFive[lastFive.length - 1]}`;
    }
  } else if (periodYears.length === 1) {
    dataPeriod = String(periodYears[0]);
  }

  return { years: periodYears, fiscalYears: periodFys, dataPeriod, hasHistoricalPhrase };
}

function buildResearchNotes(params: {
  tableCount: number;
  totalTableRows: number;
  outsideTableNumericCount: number;
  yearMentionCount: number;
  fiscalYearCount: number;
  stateMentions: number;
  hasDistrictLevel: boolean;
  categoryHits: number;
  percentageCount: number;
  currencyCount: number;
  growthDeclineCount: number;
  dataPeriod: string;
  caveats: string[];
}): string {
  const parts: string[] = [];
  if (params.tableCount > 0) {
    parts.push(`${params.tableCount} table${params.tableCount === 1 ? '' : 's'} (${params.totalTableRows} rows)`);
  } else if (params.outsideTableNumericCount > 0) {
    parts.push(`${params.outsideTableNumericCount} stats in prose`);
  }
  if (params.outsideTableNumericCount >= 10 && params.tableCount > 0) {
    parts.push(`${params.outsideTableNumericCount} prose figures`);
  }
  if (params.yearMentionCount >= 2 || params.fiscalYearCount >= 2) {
    parts.push(
      params.dataPeriod !== 'Data period not clearly specified'
        ? `Period: ${params.dataPeriod}`
        : 'Multi-year data',
    );
  }
  if (params.hasDistrictLevel) {
    parts.push('District-level breakdown');
  } else if (params.stateMentions >= 2) {
    parts.push(`${params.stateMentions} states/UTs`);
  }
  if (params.categoryHits >= 2) {
    parts.push('Category comparisons');
  }
  if (params.currencyCount >= 2) {
    parts.push('Financial/budget figures');
  }
  if (params.growthDeclineCount >= 2 || params.percentageCount >= 2) {
    parts.push('Growth/rate trends');
  }
  if (params.caveats.length > 0) {
    if (params.caveats.some((c) => /being collected/i.test(c))) {
      parts.push('Partial: data being collected');
    } else if (params.caveats.some((c) => /not maintained centrally/i.test(c))) {
      parts.push('Caveat: not centrally maintained');
    } else if (params.caveats.some((c) => /provisional/i.test(c))) {
      parts.push('Figures provisional');
    }
  }
  if (parts.length === 0) {
    return 'Mostly policy or narrative reply with limited quantitative indicators.';
  }
  return `${parts.join('; ')}.`;
}

/**
 * 7-Criteria Data Richness Rubric (Total = 100 pts)
 * Analyzes COMPLETE document content (tables + paragraphs + annexures):
 *   1. Quantity of useful statistical data      : 30 pts
 *   2. Number and depth of tables               : 20 pts
 *   3. Year-wise and historical data            : 15 pts
 *   4. State-wise and district-wise data        : 10 pts
 *   5. Category-wise comparisons                : 10 pts
 *   6. Financial and other statistical info     :  5 pts
 *   7. Potential for data journalism            : 10 pts
 *
 * A zero-table answer with strong paragraph stats, trends, regional breakdowns,
 * and financial figures can outrank a thin single-table reply.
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

  const tableCorpus = tableTextParts.join(' ');
  const fullCorpus = input.rawTextHint
    ? `${input.rawTextHint} ${tableCorpus}`
    : [
        tableCorpus,
        input.newsroomSummary || '',
        input.questionSummary || '',
        input.subjectHint || '',
        ...(input.keyFigures || []).map((k) => `${k.label} ${k.value} ${k.unit ?? ''} ${k.context ?? ''}`),
      ].join(' ');

  // Remove exact table rows from rawTextHint when estimating paragraph/outside-table figures
  let proseCorpus = input.rawTextHint || [
    input.newsroomSummary || '',
    input.questionSummary || '',
    ...(input.keyFigures || []).map((k) => `${k.label} ${k.value} ${k.unit ?? ''}`),
  ].join(' ');
  if (input.rawTextHint && tableCorpus) {
    const totalStatCountRaw = countStatisticalFigures(fullCorpus);
    const tableStatCountRaw = countStatisticalFigures(tableCorpus);
    proseCorpus = totalStatCountRaw >= tableStatCountRaw ? input.rawTextHint : '';
  }

  const allStatsInFull = countStatisticalFigures(fullCorpus);
  const statsInTables = countStatisticalFigures(tableCorpus);
  const rawOutsideEstimate = input.rawTextHint
    ? Math.max(0, allStatsInFull - Math.min(allStatsInFull, Math.max(statsInTables, tableNumericCells)))
    : countStatisticalFigures(proseCorpus);
  const outsideTableNumericCount = rawOutsideEstimate;

  const detectedNumericTokens = Math.max(allStatsInFull, tableNumericCells + outsideTableNumericCount);
  const numericTokenCount = Math.max(detectedNumericTokens, input.modelNumericCount || 0);

  const detectedPercentages = (fullCorpus.match(/\b\d+(?:\.\d+)?\s*(?:%|per\s*cent|percent)\b/gi) || []).length;
  const percentageCount = Math.max(detectedPercentages, input.modelPercentageCount || 0);

  const detectedCurrency = (
    fullCorpus.match(
      /(?:[₹$]|\b(?:rs\.?|inr|crore|crores|cr\.|lakh|lakhs|billion|million|trillion|usd|rupees)\b)/gi,
    ) || []
  ).length;
  const currencyCount = Math.max(detectedCurrency, input.modelCurrencyCount || 0);

  const unitMetricsCount = (
    fullCorpus.match(
      /\b\d[\d,]*(?:\.\d+)?\s*(?:km|kms|kilometre|kilometres|meter|metres|sq\.?\s*km|hectares?|acres?|tonnes?|mt|mmt|mw|gw|kw|kwh|litres?|lpd|mld|cases?|deaths?|accidents?|schools?|hospitals?|beds?|doctors?|teachers?|students?|beneficiaries?|households?|families?|workers?|employees?|vacancies?|posts?|projects?|bridges?|trains?|flights?|airports?|ports?|villages?|districts?|wards?|complaints?|firs?|arrests?|convictions?)\b/gi,
    ) || []
  ).length;

  const growthDeclineCount = (
    fullCorpus.match(
      /\b(?:increase[sd]?|increasing|decrease[sd]?|decreasing|growth|grew|decline[sd]?|declining|rise[sn]?|rose|fall|fell|fallen|drop(?:ped)?|surge[sd]?|jump(?:ed)?|dip(?:ped)?|higher than|lower than|compared to|as against|up by|down by|doubled|halved|cagr|yoy|shortfall|surplus|deficit|gap of|variation|fluctuat(?:ed|ion)|expansion|reduction|improvement)\b/gi,
    ) || []
  ).length;

  // Criterion 3: Year-wise and historical data (15 pts)
  const { years, fiscalYears, dataPeriod, hasHistoricalPhrase } = extractYearsAndPeriod(
    fullCorpus,
    input.sittingDateHint,
  );
  const yearMentionCount = Math.max(years.length, fiscalYears.length, input.modelYearCount || 0);
  const yearSeriesPts = clamp(
    (yearMentionCount >= 6
      ? 9
      : yearMentionCount >= 4
        ? 7.5
        : yearMentionCount >= 3
          ? 6
          : yearMentionCount >= 2
            ? 4
            : yearMentionCount === 1
              ? 1.5
              : 0) +
      (fiscalYears.length >= 2 ? 3 : fiscalYears.length === 1 ? 1.5 : 0) +
      (hasHistoricalPhrase ? 3 : 0),
    0,
    15,
  );

  // Criterion 4: State-wise and district-wise data (10 pts)
  let distinctStates = 0;
  for (const s of STATE_REGEX_LIST) {
    if (s.re.test(fullCorpus)) distinctStates += 1;
  }
  const hasStateWisePhrase = /\b(?:state[- ]?wise|state\/ut|states?\s*(?:and|&|\/)\s*(?:uts?|union territories)|regional|zone[- ]?wise|circle[- ]?wise)\b/i.test(
    fullCorpus,
  );
  const hasDistrictLevel = /\b(?:district[- ]?wise|districts?|block[- ]?wise|tehsil|taluka|constituency[- ]?wise|municipal|city[- ]?wise|town[- ]?wise|aspirational districts?)\b/i.test(
    fullCorpus,
  );
  const stateOrDistrictCount =
    distinctStates + (hasDistrictLevel ? 3 : 0) + (hasStateWisePhrase ? 2 : 0);
  const geographyPts = clamp(
    (distinctStates >= 15
      ? 7
      : distinctStates >= 8
        ? 5.5
        : distinctStates >= 4
          ? 4
          : distinctStates >= 2
            ? 2.5
            : distinctStates === 1
              ? 1
              : 0) +
      (hasStateWisePhrase ? 1.5 : 0) +
      (hasDistrictLevel ? 2.5 : 0),
    0,
    10,
  );

  // Criterion 5: Category-wise comparisons (10 pts)
  const categoryPatterns = [
    /\b(?:category[- ]?wise|sector[- ]?wise|scheme[- ]?wise|type[- ]?wise|gender[- ]?wise|age[- ]?(?:wise|group)|caste[- ]?wise|class[- ]?wise|grade[- ]?wise|department[- ]?wise|ministry[- ]?wise|bank[- ]?wise|airport[- ]?wise|port[- ]?wise|zone[- ]?wise|crop[- ]?wise|fuel[- ]?wise|disease[- ]?wise|crime[- ]?wise|reason[- ]?wise|source[- ]?wise|stage[- ]?wise|component[- ]?wise|group[- ]?wise|agency[- ]?wise|utility[- ]?wise|psu[- ]?wise)\b/gi,
    /\b(?:male|female|women|men|children|transgender|rural|urban|semi[- ]?urban|tribal|minorities|minority|ews|obc|sc\/st|scheduled castes?|scheduled tribes?|bpl|apl|public sector|private sector|msme|formal|informal|domestic|international|central|state sector|small|medium|large)\b/gi,
    /\b(?:target(?:ed)?\s*(?:vs\.?|versus|and)\s*achiev|sanctioned\s*(?:vs\.?|versus|and)\s*(?:in[- ]?position|vacant|filled|released|utilized)|allocated\s*(?:vs\.?|versus|and)\s*(?:spent|utilized|released)|share of|proportion of|ratio of|percentage of|breakdown|distribution|comparison|compared with|comparative|top \d+|bottom \d+|ranking|ranked|disparity|per capita)\b/gi,
  ];
  let categoryHits = 0;
  for (const pat of categoryPatterns) {
    const m = fullCorpus.match(pat) || [];
    categoryHits += Math.min(6, new Set(m.map((x) => x.toLowerCase())).size);
  }
  const categoryComparisonCount = categoryHits;
  const categoryPts = clamp(
    (categoryHits >= 8
      ? 8
      : categoryHits >= 5
        ? 6.5
        : categoryHits >= 3
          ? 4.5
          : categoryHits >= 2
            ? 3
            : categoryHits === 1
              ? 1.5
              : 0) +
      (maxTableColumns >= 4 ? 2 : maxTableColumns === 3 ? 1 : 0),
    0,
    10,
  );

  // Criterion 6: Financial and other statistical information (5 pts)
  const financialKeywords = (
    fullCorpus.match(
      /\b(?:budget|allocation|allocated|expenditure|outlay|sanctioned|released|utilized|utilisation|utilization|unspent|surrendered|subsidy|subsidies|revenue|expenditures?|collection|tax|gst|grant|grants|fund|funds|disbursed|disbursement|arrears|dues|npa|npas|loan|credit|investment|gdp|capex|opex|tariff|cost|estimate|revised estimate|actuals?|receipts?|compensation|fine|penalty|royalty|dividend|debt|borrowing|premium|claim)\b/gi,
    ) || []
  ).length;
  const financialPts = clamp(
    (currencyCount > 0 ? Math.min(2.5, Math.log10(currencyCount + 1) * 2.2) : 0) +
      (financialKeywords > 0 ? Math.min(1.5, Math.log10(financialKeywords + 1) * 1.4) : 0) +
      (percentageCount > 0 ? Math.min(1.0, Math.log10(percentageCount + 1) * 1.0) : 0),
    0,
    5,
  );

  // Criterion 1: Quantity of useful statistical data (30 pts) — counts BOTH table AND paragraph figures!
  const effectiveStatVolume = numericTokenCount + unitMetricsCount * 0.5;
  const volumePts = effectiveStatVolume > 0 ? clamp(Math.log10(effectiveStatVolume + 1) * 7.8, 0, 19) : 0;
  const proseDepthPts =
    outsideTableNumericCount > 0
      ? clamp(Math.log10(outsideTableNumericCount + 1) * 3.2, 0, 5.5)
      : 0;
  const ratesAndGrowthPts = clamp(
    Math.min(3, percentageCount * 0.6) + Math.min(2.5, growthDeclineCount * 0.5),
    0,
    5.5,
  );
  const usefulStatsPts = clamp(volumePts + proseDepthPts + ratesAndGrowthPts, 0, 30);

  // Criterion 2: Number and depth of tables (20 pts)
  const tablePresencePts =
    tableCount >= 4 ? 7 : tableCount === 3 ? 5.8 : tableCount === 2 ? 4.5 : tableCount === 1 ? 3 : 0;
  const tableRowsPts = totalTableRows > 0 ? clamp(Math.log10(totalTableRows + 1) * 3.6, 0, 6.5) : 0;
  const tableCellsColsPts =
    totalTableCells > 0
      ? clamp(
          Math.log10(totalTableCells + 1) * 1.8 + (maxTableColumns >= 5 ? 2.5 : maxTableColumns >= 3 ? 1.5 : 0.5),
          0,
          6.5,
        )
      : 0;
  const tableDepthPts = tableCount > 0 ? clamp(tablePresencePts + tableRowsPts + tableCellsColsPts, 0, 20) : 0;

  // Criterion 7: Potential for data journalism (10 pts)
  const accountabilityHits = (
    fullCorpus.match(
      /\b(?:vacanc(?:y|ies)|vacant|pending|backlog|delay(?:ed|s)?|shortage|shortfall|unspent|surrendered|overrun|fraud|scam|embezzlement|corruption|fatal|deaths?|killed|injured|accidents?|complaints?|violations?|non[- ]?compliance|default(?:er|ed)?|missing|dropout|malnutrition|unemployment|pollution|contamination|extreme|rejected|cancelled|closed|shut down|sick|loss(?:es)?|arrears|dispute|sub[- ]?judice)\b/gi,
    ) || []
  ).length;
  const multiDimCount =
    (yearMentionCount >= 2 ? 1 : 0) +
    (distinctStates >= 2 || hasDistrictLevel ? 1 : 0) +
    (categoryHits >= 2 ? 1 : 0) +
    (currencyCount >= 1 || percentageCount >= 1 ? 1 : 0);
  const journalismPts = clamp(
    (multiDimCount >= 4
      ? 4
      : multiDimCount === 3
        ? 3.2
        : multiDimCount === 2
          ? 2
          : multiDimCount === 1
            ? 0.8
            : 0) +
      (growthDeclineCount >= 4 ? 2 : growthDeclineCount >= 2 ? 1.2 : growthDeclineCount === 1 ? 0.5 : 0) +
      (accountabilityHits >= 4 ? 2.5 : accountabilityHits >= 2 ? 1.5 : accountabilityHits === 1 ? 0.7 : 0) +
      (unitMetricsCount >= 4 || (input.keyFigures && input.keyFigures.length >= 3) ? 1.5 : unitMetricsCount >= 1 ? 0.8 : 0),
    0,
    10,
  );

  // Sum all 7 criteria cleanly -> Total out of 100
  const sStats = round1(usefulStatsPts);
  const sTables = round1(tableDepthPts);
  const sYears = round1(yearSeriesPts);
  const sGeo = round1(geographyPts);
  const sCat = round1(categoryPts);
  const sFin = round1(financialPts);
  const sJourno = round1(journalismPts);

  const compositeScore = round1(clamp(sStats + sTables + sYears + sGeo + sCat + sFin + sJourno, 0, 100));
  const hasMultiYearOrRegionalBreakdown = Boolean(
    input.hasMultiYearOrRegionalBreakdown ||
      (yearMentionCount >= 2 && (distinctStates >= 2 || hasDistrictLevel || totalTableRows >= 5)) ||
      (tableCount > 0 && totalTableRows >= 10),
  );

  const contentCategory = classifyDocumentContent({
    tableCount,
    totalTableRows,
    totalTableCells,
    numericTokenCount,
    outsideTableNumericCount,
    percentageCount,
    currencyCount,
    yearMentionCount,
    stateOrDistrictCount,
    compositeScore,
  });

  const researchNotes = buildResearchNotes({
    tableCount,
    totalTableRows,
    outsideTableNumericCount,
    yearMentionCount,
    fiscalYearCount: fiscalYears.length,
    stateMentions: distinctStates,
    hasDistrictLevel,
    categoryHits,
    percentageCount,
    currencyCount,
    growthDeclineCount,
    dataPeriod,
    caveats: input.dataGapsAndCaveats || [],
  });

  const scoreBreakdown: ScoreBreakdownItem[] = [
    {
      category: 'stats',
      label: 'Quantity of useful statistical data',
      count: numericTokenCount,
      points: sStats,
      maxPoints: 30,
      detail: `${numericTokenCount} statistical figures (${outsideTableNumericCount} outside tables, ${tableNumericCells} in tables) · ${percentageCount} % · ${unitMetricsCount} unit metrics · ${growthDeclineCount} change/trend cues`,
    },
    {
      category: 'tables',
      label: 'Number and depth of tables',
      count: tableCount,
      points: sTables,
      maxPoints: 20,
      detail:
        tableCount === 0
          ? 'No structured tables (prose statistics still scored across all other 80 pts)'
          : `${tableCount} table${tableCount === 1 ? '' : 's'} · ${totalTableRows} rows · ${totalTableCells} cells · up to ${maxTableColumns} cols`,
    },
    {
      category: 'years',
      label: 'Year-wise and historical data',
      count: yearMentionCount,
      points: sYears,
      maxPoints: 15,
      detail:
        dataPeriod !== 'Not specified'
          ? `Period: ${dataPeriod} (${years.length} years, ${fiscalYears.length} FY ranges${hasHistoricalPhrase ? ', historical/multi-year wording' : ''})`
          : 'No multi-year or historical period detected',
    },
    {
      category: 'geography',
      label: 'State-wise and district-wise data',
      count: stateOrDistrictCount,
      points: sGeo,
      maxPoints: 10,
      detail:
        distinctStates > 0 || hasDistrictLevel || hasStateWisePhrase
          ? `${distinctStates} states/UTs named${hasDistrictLevel ? ' · district/local-level data' : ''}${hasStateWisePhrase ? ' · state-wise breakdown' : ''}`
          : 'No state-wise or district-wise breakdown detected',
    },
    {
      category: 'categories',
      label: 'Category-wise comparisons',
      count: categoryComparisonCount,
      points: sCat,
      maxPoints: 10,
      detail:
        categoryHits > 0
          ? `${categoryHits} comparison/segmentation indicators detected${maxTableColumns >= 3 ? ` · ${maxTableColumns}-col matrix` : ''}`
          : 'No demographic, sectoral, or category-wise comparison detected',
    },
    {
      category: 'financial',
      label: 'Financial and other statistical info',
      count: currencyCount,
      points: sFin,
      maxPoints: 5,
      detail: `${currencyCount} currency/budget figures · ${financialKeywords} fiscal keywords · ${percentageCount} percentages`,
    },
    {
      category: 'journalism',
      label: 'Potential for data journalism',
      count: multiDimCount,
      points: sJourno,
      maxPoints: 10,
      detail: `${multiDimCount}/4 analytical dimensions present · ${accountabilityHits} accountability/gap signals · ${growthDeclineCount} change indicators`,
    },
  ];

  // Legacy aggregate sub-scores kept for backward compatibility
  const tableRichnessScore = sTables;
  const numericDensityScore = round1(clamp(sStats + sYears + sGeo + sCat + sFin + sJourno, 0, 80));

  return {
    scoringVersion: SCORING_VERSION,
    contentCategory,
    numericTokenCount,
    outsideTableNumericCount,
    percentageCount,
    currencyCount,
    yearMentionCount,
    stateOrDistrictCount,
    categoryComparisonCount,
    growthDeclineCount,
    tableCount,
    totalTableRows,
    totalTableCells,
    maxTableColumns,
    hasMultiYearOrRegionalBreakdown,
    dataPeriod,
    researchNotes,
    numericDensityScore,
    tableRichnessScore,
    journalismPotentialScore: sJourno,
    compositeScore,
    scoreBreakdown,
  };
}

/**
 * Single authoritative descending comparator used across:
 *   - Main Dashboard
 *   - Date-wise Search Results
 *   - Complete Session Results
 *   - Google Sheets CSV/TSV Export
 *   - Downloaded Excel (.xlsx) Files
 *   - Markdown Digest
 *
 * Compares Data-rich, Mixed, and Theory-heavy TOGETHER strictly by Data Richness Score descending.
 * Tie-breakers reward useful statistical information & comparable data — NEVER question number,
 * ministry, sitting date, or alphabetical order.
 */
export function sortRecordsByDataRichness(a: QuestionRecord, b: QuestionRecord): number {
  const aAnalysis = a.analysis;
  const bAnalysis = b.analysis;

  // Successfully analyzed documents always precede queued/fetching/failed items
  const aHas = aAnalysis ? 1 : 0;
  const bHas = bAnalysis ? 1 : 0;
  if (aHas !== bHas) return bHas - aHas;
  if (!aAnalysis || !bAnalysis) {
    // Keep failed after queued/in-progress so live pending rows show clearly
    const statusOrder = (s: QuestionRecord['status']) =>
      s === 'analyzing' ? 3 : s === 'fetching' ? 2 : s === 'indexed' ? 1 : 0;
    return statusOrder(b.status) - statusOrder(a.status);
  }

  // Primary: Data Richness Score descending (highest -> lowest)
  const scoreDiff = bAnalysis.compositeScore - aAnalysis.compositeScore;
  if (Math.abs(scoreDiff) > 0.001) return scoreDiff;

  // Tie-breaker 1: Total useful statistical information (prose stats + table cells + total figures)
  const aUseful =
    (aAnalysis.outsideTableNumericCount || 0) +
    (aAnalysis.totalTableCells || 0) +
    (aAnalysis.numericTokenCount || 0);
  const bUseful =
    (bAnalysis.outsideTableNumericCount || 0) +
    (bAnalysis.totalTableCells || 0) +
    (bAnalysis.numericTokenCount || 0);
  if (bUseful !== aUseful) return bUseful - aUseful;

  // Tie-breaker 2: Comparable data richness (years + states/districts + category comparisons + trends)
  const aComp =
    (aAnalysis.yearMentionCount || 0) +
    (aAnalysis.stateOrDistrictCount || 0) +
    (aAnalysis.categoryComparisonCount || 0) +
    (aAnalysis.growthDeclineCount || 0);
  const bComp =
    (bAnalysis.yearMentionCount || 0) +
    (bAnalysis.stateOrDistrictCount || 0) +
    (bAnalysis.categoryComparisonCount || 0) +
    (bAnalysis.growthDeclineCount || 0);
  if (bComp !== aComp) return bComp - aComp;

  // Tie-breaker 3: Tables and rows depth
  if ((bAnalysis.tableCount || 0) !== (aAnalysis.tableCount || 0)) {
    return (bAnalysis.tableCount || 0) - (aAnalysis.tableCount || 0);
  }
  if ((bAnalysis.totalTableRows || 0) !== (aAnalysis.totalTableRows || 0)) {
    return (bAnalysis.totalTableRows || 0) - (aAnalysis.totalTableRows || 0);
  }

  // Tie-breaker 4: Financial + percentage density
  const aFin = (aAnalysis.percentageCount || 0) + (aAnalysis.currencyCount || 0);
  const bFin = (bAnalysis.percentageCount || 0) + (bAnalysis.currencyCount || 0);
  return bFin - aFin;
}

/**
 * Recalculates any previously analyzed record under the latest 7-criteria rubric using its
 * real extracted tables, summaries, key figures, and text without losing any record data.
 */
export function recalculateRecordAnalysis(record: QuestionRecord): QuestionRecord {
  if (!record.analysis) return record;
  if (record.analysis.scoringVersion === SCORING_VERSION && record.analysis.dataPeriod) {
    return record;
  }
  const existing = record.analysis;
  const computed = computeDataRichnessScore({
    tables: existing.extractedTables || [],
    newsroomSummary: existing.newsroomSummary || '',
    questionSummary: existing.questionSummary || '',
    storyAngles: existing.storyAngles || [],
    keyFigures: existing.keyFigures || [],
    subjectHint: record.subject,
    sittingDateHint: record.sittingDate,
    dataGapsAndCaveats: existing.dataGapsAndCaveats || [],
    rawTextHint:
      record.answerText || record.questionText
        ? `${record.questionText || ''}\n${record.answerText || ''}\n${existing.newsroomSummary || ''}`
        : undefined,
    modelNumericCount: existing.numericTokenCount,
    modelPercentageCount: existing.percentageCount,
    modelCurrencyCount: existing.currencyCount,
    modelYearCount: existing.yearMentionCount,
    hasMultiYearOrRegionalBreakdown: existing.hasMultiYearOrRegionalBreakdown,
  });

  const nextAnalysis: DataRichnessAnalysis = {
    ...existing,
    ...computed,
  };

  return {
    ...record,
    analysis: nextAnalysis,
  };
}
