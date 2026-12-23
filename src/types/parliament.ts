export type ParliamentHouse = 'LS' | 'RS';
export type HouseSelection = 'LS' | 'RS' | 'BOTH';
export type SearchMode = 'session' | 'date';
export type QuestionType = 'STARRED' | 'UNSTARRED' | 'SHORT_NOTICE' | 'OTHER';
export type QuestionStatus = 'indexed' | 'fetching' | 'analyzing' | 'analyzed' | 'failed';
export type StoryStatus = 'to_pitch' | 'investigating' | 'filed' | 'archive';
export type ContentCategory = 'data_rich' | 'mixed' | 'theory_heavy';
export type AnalysisSource = 'local_docx' | 'local_pdf' | 'local_text' | 'gemini_ai';

export interface SessionInfo {
  house: ParliamentHouse;
  termNumber?: number;
  sessionNumber: number;
  sessionLabel: string;
  sessionPeriod?: string;
  firstSittingDate?: string;
  lastSittingDate?: string;
  isOngoing?: boolean;
  questionCount?: number;
  qaVerified?: boolean;
  year: number;
  sittingDates: string[];
  sourceUrl: string;
}

export interface SessionsDiscoveryResponse {
  lokSabha: {
    latestTerm: number;
    latestSession: SessionInfo | null;
    terms: Array<{
      termNumber: number;
      sessions: SessionInfo[];
    }>;
  };
  rajyaSabha: {
    latestSession: SessionInfo | null;
    sessions: SessionInfo[];
  };
  detectedAt: string;
  warnings: string[];
}

export interface ExtractedTable {
  title: string;
  headers: string[];
  rows: string[][];
  rowCount: number;
  columnCount: number;
  unitNote?: string;
}

export interface KeyFigure {
  label: string;
  value: string;
  unit?: string;
  context?: string;
}

export interface ScoreBreakdownItem {
  category:
    | 'stats'
    | 'tables'
    | 'years'
    | 'geography'
    | 'categories'
    | 'financial'
    | 'journalism'
    | 'numbers';
  label: string;
  count: number;
  points: number;
  maxPoints: number;
  detail: string;
}

export interface DataRichnessAnalysis {
  contentCategory: ContentCategory;
  analysisSource: AnalysisSource;
  scoringVersion?: number;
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
  extractedTables: ExtractedTable[];
  questionSummary: string;
  newsroomSummary: string;
  suggestedHeadline: string;
  storyAngles: string[];
  keyFigures: KeyFigure[];
  dataGapsAndCaveats: string[];
  pdfBytes?: number;
  pageCount?: number;
  analyzedAt: string;
}

export interface QuestionRecord {
  id: string;
  house: ParliamentHouse;
  termNumber?: number;
  sessionNumber: number;
  sessionYear?: number;
  sessionLabel: string;
  questionNumber: string;
  questionType: QuestionType;
  subject: string;
  ministry: string;
  askedBy: string[];
  sittingDate: string;
  questionText: string | null;
  answerText: string | null;
  pdfUrl: string | null;
  docUrl: string | null;
  portalUrl: string;
  status: QuestionStatus;
  downloaded?: boolean;
  errorMessage?: string;
  failureCategory?: string;
  analysis?: DataRichnessAnalysis;
}

export type MatchKind = 'primary' | 'exact' | 'broader' | 'manual' | '';

export interface SavedStoryRecord {
  id: string;
  userId: string;
  questionKey: string;
  house: ParliamentHouse;
  termNumber?: number;
  sessionNumber?: number;
  sessionYear?: number;
  sessionLabel: string;
  questionNumber: string;
  questionType: QuestionType;
  subject: string;
  ministry: string;
  askedBy?: string[];
  sittingDate: string;
  compositeScore: number;
  tableCount: number;
  numericTokenCount: number;
  pdfUrl: string;
  docUrl?: string;
  portalUrl: string;
  bookmarked: boolean;
  storyStatus: StoryStatus;
  tags: string[];
  personalNotes: string;
  suggestedHeadline: string;
  newsroomSummary: string;
  storyAngles: string[];
  keyFiguresSummary: string;
  tableTitles: string[];
  topicGroupId?: string;
  topicGroupTitle?: string;
  matchKind?: MatchKind;
  matchReason?: string;
  updatedAt?: unknown;
  createdAt?: unknown;
}

export interface TopicGroupRecord {
  id: string;
  userId: string;
  title: string;
  keywords: string[];
  primaryStoryId: string;
  primaryQuestionKey: string;
  excludedQuestionKeys: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RelatedDocumentResult {
  id: string;
  house: ParliamentHouse;
  termNumber?: number;
  sessionNumber: number;
  sessionYear?: number;
  sessionLabel: string;
  questionNumber: string;
  questionType: QuestionType;
  subject: string;
  ministry: string;
  askedBy: string[];
  sittingDate: string;
  pdfUrl: string | null;
  docUrl: string | null;
  portalUrl: string;
  matchKind: 'exact' | 'broader' | 'manual';
  matchReason: string;
  matchedTerms: string[];
  relevanceScore: number;
  excerpt?: string;
}

export interface RelatedSearchResponse {
  topicTitle: string;
  seedTerms: string[];
  corePhrases: string[];
  exactMatches: RelatedDocumentResult[];
  broaderMatches: RelatedDocumentResult[];
  manualMatches?: RelatedDocumentResult[];
  searchedSessions: {
    lsSessions: number;
    rsSessions: number;
    totalDocsScanned: number;
    yearsCovered: string[];
  };
  generatedAt: string;
}

export interface ResearchSnapshotSummaryItem {
  id: string;
  house: ParliamentHouse;
  questionNumber: string;
  subject: string;
  ministry: string;
  sittingDate: string;
  compositeScore: number;
  tableCount: number;
  numericTokenCount: number;
  pdfUrl: string;
  suggestedHeadline: string;
}

export interface ResearchSnapshot {
  id: string;
  userId: string;
  label: string;
  houseSelection: HouseSelection;
  sessionSummary: string;
  totalCollected: number;
  totalAnalyzed: number;
  totalTablesFound: number;
  totalNumericFigures: number;
  topItems: ResearchSnapshotSummaryItem[];
  createdAt?: unknown;
}

export type StreamPhase =
  | 'idle'
  | 'discovering'
  | 'indexing'
  | 'analyzing'
  | 'complete'
  | 'stopped'
  | 'error';

export interface ResearchProgress {
  phase: StreamPhase;
  message: string;
  totalIndexed: number;
  queuedCount: number;
  downloadedCount: number;
  analyzedCount: number;
  failedCount: number;
  dataRichCount: number;
  mixedCount: number;
  theoryHeavyCount: number;
  activeLabel?: string;
  error?: string;
  resolvedSummary?: string;
}
