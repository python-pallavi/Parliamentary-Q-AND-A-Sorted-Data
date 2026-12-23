import * as cheerio from 'cheerio';
import {
  assertAllowedOfficialUrl,
  discoverSessions,
  normalizeDateToken,
} from './sansadClient.ts';
import type {
  ParliamentHouse,
  QuestionType,
  RelatedDocumentResult,
  RelatedSearchResponse,
} from '../src/types/parliament.ts';

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://sansad.in/',
};

// Parliamentary boilerplate & generic words that must NEVER drive topic matching alone
const STOPWORDS = new Set([
  'about', 'above', 'according', 'account', 'across', 'act', 'action', 'acts', 'actually',
  'add', 'added', 'additional', 'address', 'addressed', 'addressing', 'adequacy', 'adequate',
  'adopted', 'advise', 'affected', 'after', 'again', 'against', 'agencies', 'agency', 'agenda',
  'ago', 'agree', 'agreed', 'aid', 'aim', 'aimed', 'aims', 'all', 'allocated', 'allocation',
  'allocations', 'allow', 'allowed', 'along', 'already', 'also', 'although', 'always', 'amend',
  'amended', 'amendment', 'among', 'amount', 'amounts', 'and', 'annexure', 'annual', 'another',
  'answer', 'answered', 'any', 'anyone', 'anything', 'apart', 'appear', 'appeared', 'application',
  'applications', 'applied', 'apply', 'appointed', 'approach', 'approved', 'approx', 'approximate',
  'approximately', 'are', 'area', 'areas', 'arise', 'arising', 'around', 'arrangements', 'ask',
  'asked', 'aspect', 'aspects', 'assess', 'assessed', 'assessment', 'assistance', 'associated',
  'association', 'attempt', 'attention', 'authorities', 'authority', 'availability', 'available',
  'average', 'aware', 'away', 'back', 'based', 'basic', 'basis', 'become', 'been', 'before',
  'being', 'below', 'beneficiaries', 'beneficiary', 'benefit', 'benefits', 'besides', 'best',
  'better', 'between', 'beyond', 'bill', 'billion', 'board', 'boards', 'bodies', 'body', 'both',
  'brief', 'bring', 'bringing', 'brought', 'budget', 'budgetary', 'but', 'call', 'called', 'campaign',
  'can', 'cannot', 'capacity', 'carry', 'carried', 'case', 'cases', 'categories', 'category',
  'cause', 'caused', 'causes', 'cent', 'central', 'centre', 'certain', 'chairman', 'challenge',
  'challenges', 'change', 'changes', 'check', 'checked', 'checking', 'circular', 'cities', 'city',
  'claim', 'claims', 'clear', 'clearly', 'close', 'code', 'collect', 'collected', 'collection',
  'come', 'coming', 'commission', 'committee', 'common', 'companies', 'company', 'compared',
  'comparison', 'complete', 'completed', 'compliance', 'comprehensive', 'comprise', 'comprising',
  'concern', 'concerned', 'concerning', 'concerns', 'condition', 'conditions', 'conduct', 'conducted',
  'conducting', 'connect', 'connection', 'consider', 'consideration', 'considered', 'considering',
  'constitute', 'constituted', 'construction', 'contain', 'contained', 'continue', 'continued',
  'continuing', 'control', 'controlled', 'cooperation', 'coordination', 'copy', 'core', 'corporate',
  'corporation', 'correct', 'cost', 'costs', 'could', 'count', 'counter', 'countries', 'country',
  'countrywide', 'course', 'cover', 'coverage', 'covered', 'covering', 'create', 'created',
  'criteria', 'crore', 'crores', 'curb', 'curbing', 'current', 'currently', 'daily', 'data',
  'date', 'dates', 'day', 'days', 'deal', 'dealing', 'decide', 'decided', 'decision', 'decisions',
  'decline', 'decrease', 'decreased', 'delayed', 'delays', 'demand', 'department', 'departments',
  'depend', 'depending', 'deputy', 'describe', 'design', 'designed', 'despite', 'detail', 'detailed',
  'details', 'detected', 'develop', 'developed', 'developing', 'development', 'did', 'different',
  'difficult', 'direct', 'directed', 'direction', 'directions', 'directive', 'directorate',
  'disburse', 'disbursed', 'disbursement', 'discuss', 'discussed', 'discussion', 'district',
  'districts', 'division', 'does', 'doing', 'done', 'down', 'draft', 'drive', 'drives', 'due',
  'during', 'each', 'earlier', 'early', 'easy', 'economic', 'effect', 'effective', 'effectively',
  'effectiveness', 'effects', 'effort', 'efforts', 'eight', 'either', 'eligible', 'enable',
  'end', 'enforce', 'enforced', 'enforcement', 'enhance', 'ensure', 'ensured', 'ensuring', 'enter',
  'entities', 'entity', 'entitled', 'equal', 'especially', 'essential', 'establish', 'established',
  'establishment', 'estimate', 'estimated', 'estimates', 'etc', 'even', 'event', 'ever', 'every',
  'examine', 'examined', 'example', 'except', 'excess', 'exist', 'existing', 'exists', 'expand',
  'expansion', 'expect', 'expected', 'expenditure', 'expense', 'expenses', 'explain', 'extend',
  'extended', 'extent', 'extra', 'face', 'faced', 'facilitate', 'facilities', 'facility', 'fact',
  'factors', 'facts', 'fail', 'failed', 'failure', 'fall', 'far', 'fast', 'favour', 'features',
  'fee', 'fees', 'few', 'field', 'figure', 'figures', 'file', 'filed', 'fill', 'filled', 'final',
  'finalise', 'finalised', 'finance', 'financial', 'find', 'findings', 'first', 'fiscal', 'five',
  'fix', 'fixed', 'focus', 'follow', 'followed', 'following', 'for', 'force', 'forces', 'form',
  'formed', 'former', 'forms', 'forth', 'found', 'four', 'framework', 'free', 'from', 'full',
  'fully', 'function', 'functioning', 'functions', 'fund', 'funded', 'funding', 'funds', 'further',
  'future', 'gap', 'gaps', 'general', 'generally', 'generated', 'get', 'getting', 'give', 'given',
  'gives', 'giving', 'global', 'goal', 'goals', 'going', 'good', 'goods', 'got', 'govt', 'government',
  'grant', 'granted', 'grants', 'greater', 'gross', 'group', 'groups', 'grow', 'growing', 'growth',
  'guideline', 'guidelines', 'had', 'half', 'handle', 'handling', 'happen', 'happened', 'has',
  'have', 'having', 'head', 'heads', 'held', 'help', 'helped', 'helping', 'hence', 'here', 'high',
  'higher', 'highest', 'highlight', 'hold', 'home', 'hon', 'honble', 'house', 'how', 'however',
  'hundred', 'identify', 'identified', 'impact', 'implement', 'implementation', 'implemented',
  'implementing', 'important', 'improve', 'improved', 'improvement', 'improving', 'include',
  'included', 'includes', 'including', 'income', 'increase', 'increased', 'increases', 'increasing',
  'incurred', 'india', 'indian', 'indicate', 'indicated', 'individual', 'individuals', 'inform',
  'information', 'informed', 'initial', 'initiative', 'initiatives', 'inr', 'inspect', 'inspection',
  'instance', 'instances', 'instead', 'institute', 'institutes', 'institution', 'institutions',
  'instruction', 'instructions', 'integrated', 'intended', 'interest', 'inter', 'internal',
  'international', 'into', 'introduce', 'introduced', 'involve', 'involved', 'involving', 'issue',
  'issued', 'issues', 'item', 'items', 'its', 'joint', 'june', 'july', 'just', 'keep', 'kept',
  'key', 'kind', 'know', 'known', 'lack', 'laid', 'lakh', 'lakhs', 'large', 'largest', 'last',
  'late', 'later', 'latest', 'launch', 'launched', 'law', 'laws', 'lead', 'leading', 'least',
  'leave', 'led', 'legal', 'less', 'let', 'letter', 'level', 'levels', 'life', 'light', 'like',
  'likely', 'limit', 'limited', 'line', 'lines', 'link', 'linked', 'list', 'listed', 'lists',
  'little', 'local', 'located', 'location', 'locations', 'long', 'look', 'loss', 'low', 'lower',
  'lowest', 'madam', 'made', 'main', 'mainly', 'maintain', 'maintained', 'major', 'majority',
  'make', 'making', 'manage', 'management', 'manner', 'many', 'march', 'market', 'matter', 'matters',
  'maximum', 'may', 'mean', 'means', 'meant', 'measure', 'measures', 'mechanism', 'mechanisms',
  'meet', 'meeting', 'member', 'members', 'mention', 'mentioned', 'method', 'mid', 'might', 'million',
  'millions', 'min', 'minimum', 'minister', 'ministries', 'ministry', 'minor', 'mission', 'mode',
  'model', 'modern', 'modified', 'money', 'monitor', 'monitored', 'monitoring', 'month', 'monthly',
  'months', 'more', 'most', 'mostly', 'move', 'much', 'multiple', 'must', 'name', 'named', 'names',
  'nation', 'national', 'nationwide', 'nature', 'near', 'necessary', 'need', 'needed', 'needs',
  'neither', 'net', 'network', 'new', 'next', 'nine', 'non', 'none', 'nor', 'normal', 'norms',
  'north', 'not', 'note', 'noted', 'notice', 'notification', 'notified', 'november', 'now', 'number',
  'numbers', 'num', 'object', 'objective', 'objectives', 'observation', 'observations', 'observe',
  'observed', 'obtain', 'obtained', 'october', 'off', 'offer', 'office', 'officer', 'officers',
  'offices', 'official', 'officials', 'often', 'old', 'once', 'one', 'ongoing', 'online', 'only',
  'open', 'opened', 'operate', 'operated', 'operating', 'operation', 'operational', 'operations',
  'opinion', 'opportunity', 'option', 'order', 'orders', 'organisation', 'organisations',
  'organization', 'organizations', 'organized', 'origin', 'other', 'others', 'our', 'out', 'outcome',
  'outcomes', 'outline', 'output', 'outside', 'over', 'overall', 'own', 'owned', 'paid', 'panel',
  'para', 'paragraph', 'parliament', 'part', 'particular', 'particularly', 'parties', 'parts',
  'party', 'pass', 'passed', 'past', 'pay', 'payment', 'payments', 'pending', 'people', 'per',
  'percent', 'percentage', 'perform', 'performance', 'performed', 'period', 'periods', 'permit',
  'permitted', 'person', 'persons', 'phase', 'phases', 'place', 'placed', 'plan', 'planned',
  'planning', 'plans', 'platform', 'please', 'point', 'points', 'policies', 'policy', 'portal',
  'position', 'positive', 'possible', 'post', 'posts', 'potential', 'power', 'powers', 'practice',
  'practices', 'prepare', 'prepared', 'present', 'presented', 'presently', 'press', 'prevent',
  'prevention', 'preventive', 'previous', 'previously', 'price', 'prices', 'primary', 'prime',
  'prior', 'priority', 'private', 'problem', 'problems', 'procedure', 'procedures', 'process',
  'programme', 'program', 'programs', 'programmes', 'progress', 'project', 'projects', 'promote',
  'promoted', 'promotion', 'proper', 'properly', 'proposal', 'proposals', 'propose', 'proposed',
  'protect', 'protected', 'protection', 'provide', 'provided', 'providing', 'provision', 'provisions',
  'public', 'published', 'purpose', 'purposes', 'pursuant', 'put', 'quality', 'quantity', 'quarter',
  'question', 'questions', 'quick', 'quite', 'raise', 'raised', 'range', 'rate', 'rates', 'rather',
  'ratio', 'reach', 'reached', 'read', 'ready', 'real', 'reason', 'reasons', 'receipt', 'receive',
  'received', 'recent', 'recently', 'record', 'recorded', 'records', 'reduce', 'reduced', 'reduction',
  'refer', 'reference', 'referred', 'refers', 'reform', 'reforms', 'regard', 'regarding', 'region',
  'regional', 'regions', 'register', 'registered', 'registration', 'regular', 'regularly', 'regulate',
  'regulated', 'regulation', 'regulations', 'regulatory', 'reiterate', 'reject', 'rejected', 'relate',
  'related', 'relating', 'relation', 'relative', 'release', 'released', 'relevant', 'relief', 'remain',
  'remained', 'remaining', 'remains', 'remark', 'remedial', 'remove', 'removed', 'renew', 'repair',
  'replace', 'replied', 'replies', 'reply', 'report', 'reported', 'reports', 'request', 'requested',
  'require', 'required', 'requirement', 'requirements', 'research', 'resident', 'residents', 'resolve',
  'resolved', 'resource', 'resources', 'respect', 'respective', 'respectively', 'respond', 'response',
  'responsibility', 'responsible', 'rest', 'result', 'resulted', 'resulting', 'results', 'retain',
  'return', 'revenue', 'review', 'reviewed', 'revised', 'revision', 'right', 'rights', 'rise',
  'rising', 'role', 'roll', 'route', 'rule', 'rules', 'run', 'running', 'rupee', 'rupees', 'said',
  'same', 'sanction', 'sanctioned', 'sanctions', 'save', 'say', 'scale', 'scheme', 'schemes', 'scope',
  'second', 'section', 'sections', 'sector', 'sectors', 'see', 'seek', 'seeking', 'seen', 'select',
  'selected', 'selection', 'send', 'sent', 'separate', 'separately', 'september', 'series', 'serious',
  'serve', 'served', 'service', 'services', 'session', 'set', 'setting', 'seven', 'several', 'shall',
  'share', 'shared', 'short', 'should', 'show', 'showed', 'shown', 'shows', 'side', 'sign', 'signed',
  'significant', 'similar', 'simple', 'since', 'single', 'sir', 'site', 'sites', 'situation', 'six',
  'size', 'slow', 'small', 'smt', 'shri', 'prof', 'dr', 'mr', 'ms', 'km', 'social', 'society',
  'solution', 'solutions', 'some', 'soon', 'sort', 'sought', 'source', 'sources', 'south', 'speaker',
  'special', 'specific', 'specifically', 'specified', 'spend', 'spending', 'spent', 'stage', 'standard',
  'standards', 'start', 'started', 'state', 'stated', 'statement', 'states', 'statistical', 'statistics',
  'status', 'statutory', 'step', 'steps', 'still', 'stop', 'strategy', 'strengthen', 'strengthened',
  'strengthening', 'strict', 'strong', 'structure', 'study', 'subject', 'submit', 'submitted',
  'subsequent', 'subsidy', 'such', 'suitable', 'sum', 'summary', 'supply', 'support', 'supported',
  'supporting', 'sure', 'survey', 'system', 'systems', 'table', 'tackle', 'tackling', 'take', 'taken',
  'taking', 'target', 'targeted', 'targets', 'task', 'team', 'technical', 'tell', 'ten', 'term',
  'terms', 'territories', 'territory', 'than', 'that', 'the', 'their', 'them', 'themselves', 'then',
  'there', 'thereafter', 'thereby', 'therefore', 'thereof', 'these', 'they', 'thing', 'think', 'third',
  'this', 'those', 'though', 'thousand', 'thousands', 'three', 'through', 'throughout', 'thus',
  'till', 'time', 'times', 'together', 'told', 'top', 'total', 'towards', 'toward', 'track', 'trade',
  'traditional', 'trained', 'training', 'transparent', 'trend', 'trends', 'true', 'try', 'turn',
  'two', 'type', 'types', 'under', 'undertake', 'undertaken', 'undue', 'union', 'unit', 'units',
  'unless', 'unlike', 'until', 'upon', 'upper', 'urban', 'urgent', 'use', 'used', 'useful', 'user',
  'users', 'using', 'ut', 'uts', 'utilise', 'utilised', 'utilisation', 'utilize', 'utilized',
  'utilization', 'value', 'values', 'various', 'verify', 'verified', 'very', 'via', 'view', 'views',
  'violation', 'violations', 'viz', 'volume', 'want', 'wanted', 'was', 'way', 'ways', 'well', 'went',
  'were', 'west', 'what', 'when', 'where', 'whereas', 'whether', 'which', 'while', 'who', 'whole',
  'whom', 'whose', 'why', 'wide', 'widely', 'will', 'with', 'within', 'without', 'word', 'work',
  'worked', 'working', 'works', 'world', 'would', 'written', 'year', 'yearly', 'years', 'yes', 'yet',
  'zero', 'zone', 'zones',
  // Month names & very weak modifiers
  'january', 'february', 'april', 'august', 'december', 'financial', 'fiscal', 'india', 'indian',
  'bharat', 'pradesh', 'anti', 'post', 'pre', 'sub', 'multi', 'inter', 'intra', 'over', 'self',
]);

// High-signal short parliamentary acronyms allowed even if < 4 characters
const SHORT_ACRONYMS = new Set([
  'ai', 'ev', '5g', '6g', 'ed', 'gst', 'upi', 'rbi', 'ndps', 'ncb', 'dri', 'nia', 'cbi',
  'npa', 'gdp', 'cpi', 'wpi', 'fdi', 'rte', 'nep', 'ngt', 'fir', 'bns', 'ipc', 'rti', 'pil',
  'nri', 'oci', 'epf', 'pf', 'lic', 'sbi', 'boi', 'pnb', 'iim', 'iit', 'ugc', 'who', 'imf',
  'wto', 'un', 'ftx', 'cbd', 'thc', 'lsd', 'mdma', 'hiv', 'tb', 'dengue', 'mnp', 'sim', 'kyc',
  'msme', 'pmay', 'nhai', 'isro', 'drdo', 'sebi', 'cpcb', 'dgca', 'fssai', 'epfo', 'aiims',
]);

// Very generic single nouns that should NOT trigger standalone exact matches
const GENERIC_SINGLE_NOUNS = new Set([
  'health', 'education', 'food', 'water', 'road', 'roads', 'land', 'bank', 'banks', 'banking',
  'school', 'schools', 'college', 'colleges', 'hospital', 'hospitals', 'train', 'trains', 'rail',
  'railway', 'railways', 'power', 'energy', 'fuel', 'gas', 'oil', 'coal', 'steel', 'textile',
  'youth', 'women', 'woman', 'child', 'children', 'senior', 'elderly', 'farmer', 'farmers',
  'student', 'students', 'worker', 'workers', 'employee', 'employees', 'patient', 'patients',
  'family', 'families', 'rural', 'village', 'villages', 'housing', 'house', 'houses', 'bridge',
  'bridges', 'airport', 'airports', 'port', 'ports', 'highway', 'highways', 'digital', 'online',
  'cyber', 'crime', 'crimes', 'police', 'court', 'courts', 'tax', 'taxes', 'debt', 'loan', 'loans',
  'credit', 'job', 'jobs', 'skill', 'skills', 'salary', 'wage', 'wages', 'pension', 'fund',
  'insurance', 'export', 'exports', 'import', 'imports', 'market', 'markets', 'border', 'borders',
  'forest', 'forests', 'climate', 'weather', 'rain', 'flood', 'floods', 'drought', 'river', 'rivers',
  'clean', 'green', 'solar', 'smart', 'safe', 'safety', 'security', 'medical', 'disease', 'diseases',
  'cancer', 'mental', 'drug', 'drugs', 'abuse', 'addiction', 'alcohol', 'tobacco', 'tourism',
  'culture', 'sports', 'space', 'media', 'telecom', 'mobile', 'internet', 'data', 'tech', 'technology',
  'science', 'defence', 'defense', 'army', 'navy', 'airforce', 'mining', 'mine', 'mines', 'waste',
  'plastic', 'garbage', 'traffic', 'accident', 'accidents', 'death', 'deaths', 'injury', 'injuries',
  'delay', 'shortage', 'vacancy', 'vacancies', 'recruitment', 'appointment', 'transfer', 'fraud',
  'scam', 'corruption', 'welfare', 'subsidies', 'grant', 'sector', 'industry', 'industrial',
]);

export interface SeedDocumentInput {
  id: string;
  house: ParliamentHouse;
  termNumber?: number;
  sessionNumber?: number;
  sittingDate?: string;
  subject: string;
  ministry: string;
  questionText?: string | null;
  answerText?: string | null;
  summary?: string | null;
  keyFiguresSummary?: string | null;
  tags?: string[];
}

interface SearchCandidate {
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
  questionText: string;
  answerText: string;
  pdfUrl: string | null;
  docUrl: string | null;
  portalUrl: string;
}

interface SeedProfile {
  topicTitle: string;
  queryTerms: string[];
  subjectTerms: string[];
  strongTerms: string[];
  secondaryTerms: string[];
  corePhrases: string[];
  primaryStems: string[];
  ministryNorm: string;
}

const searchCache = new Map<string, { items: SearchCandidate[]; expiresAt: number }>();
const SEARCH_CACHE_TTL_MS = 15 * 60 * 1000;

function cleanText(raw: unknown): string {
  if (raw == null) return '';
  return String(raw).replace(/\s+/g, ' ').trim();
}

function stripHtml(raw: unknown): string {
  if (raw == null) return '';
  const str = String(raw).trim();
  if (!str) return '';
  if (!str.includes('<')) return cleanText(str);
  const $ = cheerio.load(str);
  return cleanText($.text());
}

function sanitizeSearchToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
}

function normalizeQuestionType(raw: unknown): QuestionType {
  const upper = cleanText(raw).toUpperCase();
  if (upper.includes('UNSTAR')) return 'UNSTARRED';
  if (upper.includes('STAR')) return 'STARRED';
  if (upper.includes('SHORT')) return 'SHORT_NOTICE';
  return 'OTHER';
}

function toSafeOfficialUrl(raw: unknown): string | null {
  const cleaned = cleanText(raw);
  if (!cleaned) return null;
  const candidate = cleaned.startsWith('http')
    ? cleaned
    : cleaned.startsWith('/')
      ? `https://sansad.in${cleaned}`
      : `https://sansad.in/${cleaned}`;
  try {
    return assertAllowedOfficialUrl(candidate).toString();
  } catch {
    return null;
  }
}

function extractYearFromDate(dot: string | undefined): number | undefined {
  if (!dot) return undefined;
  const m = dot.match(/\b(19|20)\d{2}\b/);
  return m ? Number(m[0]) : undefined;
}

function dotToSortable(dot: string): string {
  const p = normalizeDateToken(dot).split('.');
  if (p.length === 3 && p[2].length === 4) {
    return `${p[2]}${p[1].padStart(2, '0')}${p[0].padStart(2, '0')}`;
  }
  return '';
}

function lightStem(word: string): string {
  const w = word.toLowerCase();
  if (w.length <= 4) return w;
  if (w.endsWith('ies') && w.length > 5) return `${w.slice(0, -3)}y`;
  if (w.endsWith('ing') && w.length > 6) return w.slice(0, -3);
  if (w.endsWith('ers') && w.length > 6) return w.slice(0, -3);
  if (w.endsWith('ed') && w.length > 5) return w.slice(0, -2);
  if (w.endsWith('es') && w.length > 5 && /(ch|sh|x|s|z)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) {
    return w.slice(0, -1);
  }
  return w;
}

function tokenizeMeaningful(text: string): string[] {
  const rawTokens = text
    .replace(/[’']/g, '')
    .split(/[^a-zA-Z0-9-]+/)
    .map((t) => sanitizeSearchToken(t))
    .filter(Boolean);

  const out: string[] = [];
  for (const tok of rawTokens) {
    if (/^\d+$/.test(tok)) continue; // skip bare numbers/years
    if (tok.length < 3 && !SHORT_ACRONYMS.has(tok)) continue;
    if (STOPWORDS.has(tok)) continue;
    out.push(tok);
  }
  return out;
}

function extractBigrams(text: string): string[] {
  const words = text
    .replace(/[’']/g, '')
    .split(/[^a-zA-Z0-9-]+/)
    .map((t) => sanitizeSearchToken(t))
    .filter(Boolean);

  const phrases: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < words.length - 1; i++) {
    const a = words[i];
    const b = words[i + 1];
    if (!a || !b) continue;
    if (/^\d+$/.test(a) || /^\d+$/.test(b)) continue;
    if (STOPWORDS.has(a) || STOPWORDS.has(b)) continue;
    if ((a.length < 3 && !SHORT_ACRONYMS.has(a)) || (b.length < 3 && !SHORT_ACRONYMS.has(b))) {
      continue;
    }
    const phrase = `${a} ${b}`;
    if (seen.has(phrase)) continue;
    seen.add(phrase);
    phrases.push(phrase);
  }
  return phrases;
}

function titleCasePhrase(raw: string): string {
  return raw
    .split(/\s+/)
    .map((w) => {
      if (SHORT_ACRONYMS.has(w.toLowerCase()) && w.length <= 4) return w.toUpperCase();
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ');
}

function termSpecificityScore(term: string, inSubject: boolean, freq: number): number {
  let score = inSubject ? 5 : 1;
  if (SHORT_ACRONYMS.has(term) && term.length >= 2 && term.length <= 5) score += 3.5;
  if (!GENERIC_SINGLE_NOUNS.has(term)) score += 3.5;
  if (term.length >= 8) score += 1.5;
  else if (term.length >= 6) score += 0.8;
  score += Math.min(3, freq * 0.45);
  return score;
}

function buildSeedProfile(seed: SeedDocumentInput): SeedProfile {
  const subjectClean = cleanText(seed.subject);
  const bodyClean = cleanText(
    [
      seed.questionText || '',
      seed.answerText || '',
      seed.summary || '',
      seed.keyFiguresSummary || '',
      ...(seed.tags || []),
    ].join(' '),
  );

  const subjectTokens = tokenizeMeaningful(subjectClean);
  const bodyTokens = tokenizeMeaningful(bodyClean);

  const freqMap = new Map<string, { raw: string; stem: string; inSubject: boolean; freq: number }>();
  for (const t of subjectTokens) {
    const stem = lightStem(t);
    const curr = freqMap.get(stem);
    if (curr) {
      curr.inSubject = true;
      curr.freq += 2;
      if (t.length > curr.raw.length) curr.raw = t;
    } else {
      freqMap.set(stem, { raw: t, stem, inSubject: true, freq: 2 });
    }
  }
  for (const t of bodyTokens) {
    const stem = lightStem(t);
    const curr = freqMap.get(stem);
    if (curr) {
      curr.freq += 1;
    } else {
      freqMap.set(stem, { raw: t, stem, inSubject: false, freq: 1 });
    }
  }

  const ranked = Array.from(freqMap.values())
    .map((entry) => ({
      ...entry,
      spec: termSpecificityScore(entry.raw, entry.inSubject, entry.freq),
      isGeneric: GENERIC_SINGLE_NOUNS.has(entry.raw) && !SHORT_ACRONYMS.has(entry.raw),
    }))
    .sort((a, b) => b.spec - a.spec);

  const strongEntries = ranked.filter((r) => r.inSubject || !r.isGeneric).slice(0, 8);
  const secondaryEntries = ranked
    .filter((r) => !strongEntries.some((s) => s.stem === r.stem))
    .slice(0, 8);

  const subjectBigrams = extractBigrams(subjectClean);
  const bodyBigrams = extractBigrams(bodyClean).slice(0, 6);
  const corePhrases = Array.from(new Set([...subjectBigrams, ...bodyBigrams])).slice(0, 6);

  // Pick up to 4 query terms sent to official LS/RS APIs — favor non-generic distinctive stems
  const queryTerms: string[] = [];
  const seenQuery = new Set<string>();
  const addQuery = (raw: string) => {
    const q = sanitizeSearchToken(raw);
    if (!q || q.length < 3 || seenQuery.has(q)) return;
    if (STOPWORDS.has(q)) return;
    seenQuery.add(q);
    queryTerms.push(q);
  };

  // Prefer distinctive non-generic terms first (e.g., "narcotic" before "drug")
  for (const entry of ranked) {
    if (!entry.isGeneric) {
      addQuery(entry.stem.length >= 4 ? entry.stem : entry.raw);
      if (queryTerms.length >= 3) break;
    }
  }
  // Fill remaining slots with subject terms or top bigrams' key words
  if (queryTerms.length < 3) {
    for (const entry of ranked) {
      if (entry.inSubject) {
        addQuery(entry.stem.length >= 4 ? entry.stem : entry.raw);
        if (queryTerms.length >= 3) break;
      }
    }
  }
  if (queryTerms.length < 2 && corePhrases[0]) {
    for (const part of corePhrases[0].split(' ')) addQuery(part);
  }

  // Primary stems drive "Exact Topic Match"
  const primaryStems = ranked
    .filter((r) => !r.isGeneric && (r.inSubject || r.freq >= 2))
    .slice(0, 3)
    .map((r) => r.stem);
  if (primaryStems.length === 0 && strongEntries.length > 0) {
    primaryStems.push(strongEntries[0].stem);
  }

  // Build crisp journalist topic title
  let topicLabel = '';
  const topNonGeneric = ranked.find((r) => !r.isGeneric && r.inSubject);
  if (subjectBigrams.length > 0) {
    topicLabel = titleCasePhrase(subjectBigrams[0]);
  } else if (topNonGeneric) {
    topicLabel = titleCasePhrase(topNonGeneric.raw);
  } else if (subjectTokens.length > 0) {
    topicLabel = titleCasePhrase(subjectTokens.slice(0, 2).join(' '));
  } else {
    topicLabel = cleanText(seed.subject).slice(0, 50);
  }

  return {
    topicTitle: topicLabel
      ? `${topicLabel} – Related Parliamentary Questions`
      : 'Related Parliamentary Questions',
    queryTerms: queryTerms.slice(0, 4),
    subjectTerms: Array.from(new Set(subjectTokens)),
    strongTerms: strongEntries.map((e) => e.raw),
    secondaryTerms: secondaryEntries.map((e) => e.raw),
    corePhrases,
    primaryStems,
    ministryNorm: cleanText(seed.ministry).toLowerCase(),
  };
}

async function fetchJsonSafe(url: string, timeoutMs = 15000): Promise<unknown> {
  const safeUrl = assertAllowedOfficialUrl(url).toString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(safeUrl, {
      headers: DEFAULT_HEADERS,
      signal: controller.signal,
      redirect: 'follow',
    });
    if (!res.ok) return null;
    if (res.url) assertAllowedOfficialUrl(res.url);
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function queryLokSabhaTerm(
  termNumber: number,
  keyword: string,
  sessionYearMap: Map<string, number>,
): Promise<SearchCandidate[]> {
  const cacheKey = `LS:${termNumber}:${keyword.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.items;

  const base =
    `https://sansad.in/api_ls/question/qetFilteredQuestionsAns` +
    `?loksabhaNo=${encodeURIComponent(String(termNumber))}` +
    `&pageNo=1&locale=en&pageSize=60` +
    `&keyWord=${encodeURIComponent(keyword)}`;

  const raw = await fetchJsonSafe(base, 14000);
  const block = Array.isArray(raw) ? raw[0] : null;
  const list = Array.isArray(block?.listOfQuestions)
    ? (block.listOfQuestions as Record<string, unknown>[])
    : [];

  const items: SearchCandidate[] = [];
  for (const item of list) {
    const sNo = Number(item?.sessionNo) || 0;
    const qNo = cleanText(item?.quesNo);
    const qDate = normalizeDateToken(cleanText(item?.date));
    const qType = normalizeQuestionType(item?.type);
    const subject = cleanText(item?.subjects) || 'Untitled Question';
    const ministry = cleanText(item?.ministry) || 'Unspecified Ministry';
    const askedBy = Array.isArray(item?.member)
      ? item.member.map((m) => cleanText(m)).filter(Boolean)
      : [];
    const pdfUrl = toSafeOfficialUrl(item?.questionsFilePath);
    const docUrl = toSafeOfficialUrl(item?.questionsDocPath);
    const sessionYear =
      sessionYearMap.get(`${termNumber}-${sNo}`) || extractYearFromDate(qDate);

    if (!qNo || !sNo) continue;

    items.push({
      id: `LS-${termNumber}-${sNo}-${qType}-${qNo}-${qDate.replace(/\./g, '')}`,
      house: 'LS',
      termNumber,
      sessionNumber: sNo,
      sessionYear,
      sessionLabel: `${termNumber}th Lok Sabha · Session ${sNo}`,
      questionNumber: qNo,
      questionType: qType,
      subject,
      ministry,
      askedBy,
      sittingDate: qDate,
      questionText: stripHtml(item?.questionText),
      answerText: stripHtml(item?.answerText),
      pdfUrl,
      docUrl,
      portalUrl: 'https://sansad.in/ls/questions/questions-and-answers',
    });
  }

  searchCache.set(cacheKey, { items, expiresAt: Date.now() + SEARCH_CACHE_TTL_MS });
  return items;
}

async function queryRajyaSabhaAllSessions(
  keyword: string,
  sessionYearMap: Map<number, number>,
): Promise<SearchCandidate[]> {
  // Strictly sanitize before placing inside whereclause to eliminate SQL injection risk
  const safeToken = sanitizeSearchToken(keyword).replace(/-/g, ' ');
  if (!safeToken || safeToken.length < 3) return [];
  const cacheKey = `RS:ALL:${safeToken}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.items;

  // Split multi-word manual query safely; for single word search BOTH qtitle and qn_text
  const parts = safeToken
    .split(/\s+/)
    .map((p) => p.replace(/[^a-z0-9]/g, ''))
    .filter((p) => p.length >= 3)
    .slice(0, 3);
  if (parts.length === 0) return [];

  const clause =
    parts.length === 1
      ? `qtitle LIKE '%${parts[0]}%' OR qn_text LIKE '%${parts[0]}%'`
      : parts.map((p) => `(qtitle LIKE '%${p}%' OR qn_text LIKE '%${p}%')`).join(' AND ');

  const url = `https://rsdoc.nic.in/Question/Search_Questions?whereclause=${encodeURIComponent(clause)}`;
  const raw = await fetchJsonSafe(url, 18000);
  if (!Array.isArray(raw)) return [];

  const items: SearchCandidate[] = [];
  for (const row of raw) {
    const item = row as Record<string, unknown>;
    const sNo = Number(item?.ses_no) || 0;
    const qNoRaw = item?.qno != null ? String(Math.round(Number(item.qno))) : '';
    const qNo = qNoRaw && qNoRaw !== 'NaN' ? qNoRaw : cleanText(item?.qslno);
    const qDate = normalizeDateToken(cleanText(item?.ans_date));
    const qType = normalizeQuestionType(item?.qtype);
    const subject = cleanText(item?.qtitle) || 'Untitled Question';
    const ministry = cleanText(item?.min_name) || 'Unspecified Ministry';
    const prefix = cleanText(item?.shri);
    const mpName = cleanText(item?.name);
    const askedBy = mpName ? [prefix ? `${prefix} ${mpName}` : mpName] : [];
    const pdfUrl = toSafeOfficialUrl(item?.files || item?.eng_file_dsp);
    const sessionYear = sessionYearMap.get(sNo) || extractYearFromDate(qDate);

    if (!qNo || !sNo) continue;

    items.push({
      id: `RS-${sNo}-${qType}-${qNo}-${qDate.replace(/\./g, '')}`,
      house: 'RS',
      sessionNumber: sNo,
      sessionYear,
      sessionLabel: `Rajya Sabha · Session ${sNo}`,
      questionNumber: qNo,
      questionType: qType,
      subject,
      ministry,
      askedBy,
      sittingDate: qDate,
      questionText: stripHtml(item?.qn_text),
      answerText: stripHtml(item?.ans_text),
      pdfUrl,
      docUrl: null,
      portalUrl: 'https://sansad.in/rs/questions/questions-and-answers',
    });
  }

  // Sort newest first so capping preserves latest relevant records
  items.sort((a, b) => dotToSortable(b.sittingDate).localeCompare(dotToSortable(a.sittingDate)));
  const capped = items.slice(0, 400);

  searchCache.set(cacheKey, { items: capped, expiresAt: Date.now() + SEARCH_CACHE_TTL_MS });
  return capped;
}

function buildExcerpt(text: string, term: string): string | undefined {
  if (!text) return undefined;
  const lower = text.toLowerCase();
  const idx = term ? lower.indexOf(term.toLowerCase()) : -1;
  if (idx < 0) return text.length > 180 ? `${text.slice(0, 177).trim()}…` : text;
  const start = Math.max(0, idx - 65);
  const end = Math.min(text.length, idx + term.length + 115);
  const slice = text.slice(start, end).trim();
  return `${start > 0 ? '…' : ''}${slice}${end < text.length ? '…' : ''}`;
}

function makeDedupeKey(c: {
  house: string;
  sessionNumber: number;
  questionNumber: string;
  sittingDate: string;
}): string {
  return `${c.house}-${c.sessionNumber}-${c.questionNumber}-${normalizeDateToken(c.sittingDate).replace(/\./g, '')}`;
}

function scoreAndClassifyCandidate(
  cand: SearchCandidate,
  profile: SeedProfile,
): { matchKind: 'exact' | 'broader' | null; score: number; matchedTerms: string[]; reason: string; excerpt?: string } {
  const subjLower = cand.subject.toLowerCase();
  const bodyLower = `${cand.questionText} ${cand.answerText}`.toLowerCase();
  const combinedLower = `${subjLower} ${bodyLower}`;
  const subjStems = new Set(tokenizeMeaningful(cand.subject).map(lightStem));
  const bodyStems = new Set(tokenizeMeaningful(`${cand.questionText} ${cand.answerText}`).map(lightStem));

  const matchedPhrases: string[] = [];
  for (const phrase of profile.corePhrases) {
    if (subjLower.includes(phrase)) {
      matchedPhrases.push(phrase);
    } else if (bodyLower.includes(phrase)) {
      matchedPhrases.push(phrase);
    }
  }

  const matchedStrongSubj: string[] = [];
  const matchedStrongBody: string[] = [];
  const matchedSecondary: string[] = [];

  for (const term of profile.strongTerms) {
    const stem = lightStem(term);
    if (subjStems.has(stem) || subjLower.includes(term)) {
      matchedStrongSubj.push(term);
    } else if (bodyStems.has(stem) || bodyLower.includes(term)) {
      matchedStrongBody.push(term);
    }
  }

  for (const term of profile.secondaryTerms) {
    const stem = lightStem(term);
    if (subjStems.has(stem) || bodyStems.has(stem)) {
      matchedSecondary.push(term);
    }
  }

  const primaryHitSubj = profile.primaryStems.filter((ps) => subjStems.has(ps));
  const primaryHitBody = profile.primaryStems.filter((ps) => !subjStems.has(ps) && bodyStems.has(ps));

  const sameMinistry =
    Boolean(profile.ministryNorm) &&
    cand.ministry.toLowerCase().includes(profile.ministryNorm.slice(0, 18));

  const uniqueMatchedTerms = Array.from(
    new Set([
      ...matchedStrongSubj,
      ...matchedStrongBody,
      ...matchedSecondary,
    ]),
  );

  // Strict noise filter: reject weak single generic word overlaps
  const nonGenericSubjHits = matchedStrongSubj.filter((t) => !GENERIC_SINGLE_NOUNS.has(t));
  const nonGenericBodyHits = matchedStrongBody.filter((t) => !GENERIC_SINGLE_NOUNS.has(t));
  const totalUniqueHits = uniqueMatchedTerms.length + matchedPhrases.length;

  let score = 0;
  score += matchedPhrases.filter((p) => subjLower.includes(p)).length * 26;
  score += matchedPhrases.filter((p) => !subjLower.includes(p) && bodyLower.includes(p)).length * 16;
  score += primaryHitSubj.length * 20;
  score += primaryHitBody.length * 11;
  score += nonGenericSubjHits.length * 10;
  score += nonGenericBodyHits.length * 5;
  score += matchedStrongSubj.length * 6;
  score += matchedStrongBody.length * 3;
  score += matchedSecondary.length * 2.5;
  if (sameMinistry) score += 4;

  // Check for EXACT topic match
  const isExact =
    matchedPhrases.length > 0 ||
    (primaryHitSubj.length > 0 && (matchedStrongSubj.length >= 1 || matchedStrongBody.length >= 1 || matchedSecondary.length >= 1 || sameMinistry)) ||
    (nonGenericSubjHits.length >= 1 && (uniqueMatchedTerms.length >= 2 || primaryHitSubj.length >= 1)) ||
    (matchedStrongSubj.length >= 2 && score >= 20);

  if (isExact && score >= 14) {
    const termsPreview = Array.from(new Set([...matchedPhrases, ...matchedStrongSubj, ...matchedStrongBody])).slice(0, 4);
    const whereParts: string[] = [];
    if (matchedStrongSubj.length > 0 || matchedPhrases.some((p) => subjLower.includes(p))) {
      whereParts.push('headline');
    }
    if (matchedStrongBody.length > 0 || matchedPhrases.some((p) => !subjLower.includes(p) && bodyLower.includes(p))) {
      whereParts.push('question text');
    }
    const whereLabel = whereParts.length > 0 ? whereParts.join(' & ') : 'topic';
    const firstExcerptTerm = matchedPhrases[0] || matchedStrongBody[0] || matchedStrongSubj[0] || '';
    return {
      matchKind: 'exact',
      score: Math.round(score * 10) / 10,
      matchedTerms: termsPreview,
      reason: `Exact ${whereLabel} match: ${termsPreview.join(', ')}`,
      excerpt: cand.questionText ? buildExcerpt(cand.questionText, firstExcerptTerm) : undefined,
    };
  }

  // Check for BROADER related topic match (must NEVER be just 1 generic keyword!)
  const hasCorroboratedBroader =
    totalUniqueHits >= 2 ||
    (primaryHitBody.length >= 1 && (sameMinistry || matchedSecondary.length >= 1)) ||
    (primaryHitBody.length >= 1 && nonGenericBodyHits.length >= 1 && combinedLower.split(primaryHitBody[0]).length - 1 >= 2);

  if (hasCorroboratedBroader && score >= 9) {
    const termsPreview = uniqueMatchedTerms.slice(0, 4);
    const reasonParts: string[] = [];
    if (termsPreview.length > 0) reasonParts.push(`Related terms: ${termsPreview.join(', ')}`);
    if (sameMinistry) reasonParts.push('same ministry');
    const firstExcerptTerm = matchedStrongBody[0] || matchedSecondary[0] || matchedStrongSubj[0] || '';
    return {
      matchKind: 'broader',
      score: Math.round(score * 10) / 10,
      matchedTerms: termsPreview,
      reason: reasonParts.join(' · '),
      excerpt: cand.questionText ? buildExcerpt(cand.questionText, firstExcerptTerm) : undefined,
    };
  }

  return { matchKind: null, score: 0, matchedTerms: [], reason: '' };
}

export async function findRelatedParliamentDocuments(params: {
  seed: SeedDocumentInput;
  excludedIds?: string[];
  manualQuery?: string;
}): Promise<RelatedSearchResponse> {
  const discovered = await discoverSessions();
  const lsTerms = discovered.lokSabha.terms.slice(0, 3).map((t) => t.termNumber);
  if (lsTerms.length === 0) lsTerms.push(18, 17);

  const lsYearMap = new Map<string, number>();
  let lsSessionCount = 0;
  for (const term of discovered.lokSabha.terms.slice(0, 3)) {
    lsSessionCount += term.sessions.length;
    for (const s of term.sessions) {
      lsYearMap.set(`${s.termNumber || term.termNumber}-${s.sessionNumber}`, s.year);
    }
  }
  const rsYearMap = new Map<number, number>();
  for (const s of discovered.rajyaSabha.sessions) {
    rsYearMap.set(s.sessionNumber, s.year);
  }

  const seedProfile = buildSeedProfile(params.seed);
  const excludedSet = new Set(
    (params.excludedIds || []).map((x) => x.replace(/[^a-zA-Z0-9_-]/g, '_')),
  );
  const seedNormalizedKey = makeDedupeKey({
    house: params.seed.house,
    sessionNumber: params.seed.sessionNumber || 0,
    questionNumber: '',
    sittingDate: params.seed.sittingDate || '',
  });
  const seedIdSanitized = params.seed.id.replace(/[^a-zA-Z0-9_-]/g, '_');

  // If manualQuery is provided, run a fast focused cross-house search for that query
  const manualTrim = cleanText(params.manualQuery || '');
  if (manualTrim.length >= 2) {
    const manualTokens = manualTrim
      .split(/\s+/)
      .map((t) => sanitizeSearchToken(t))
      .filter((t) => t.length >= 2);
    const lsKeyword = manualTokens.slice(0, 2).join(' ') || manualTrim;
    const tasks: Array<Promise<SearchCandidate[]>> = [
      queryRajyaSabhaAllSessions(manualTrim, rsYearMap),
      ...lsTerms.map((termNum) => queryLokSabhaTerm(termNum, lsKeyword, lsYearMap)),
    ];
    const batches = await Promise.all(tasks);
    const seenKeys = new Set<string>();
    const seenSubj = new Set<string>();
    const manualMatches: RelatedDocumentResult[] = [];
    const years = new Set<string>();

    for (const batch of batches) {
      for (const cand of batch) {
        const candSan = cand.id.replace(/[^a-zA-Z0-9_-]/g, '_');
        if (candSan === seedIdSanitized || excludedSet.has(candSan)) continue;
        const dKey = makeDedupeKey(cand);
        const sKey = `${cand.house}:${cand.sittingDate}:${cand.subject.toLowerCase().slice(0, 50)}`;
        if (seenKeys.has(dKey) || seenSubj.has(sKey)) continue;
        seenKeys.add(dKey);
        seenSubj.add(sKey);

        const subjLower = cand.subject.toLowerCase();
        const bodyLower = cand.questionText.toLowerCase();
        const matched = manualTokens.filter((t) => subjLower.includes(t) || bodyLower.includes(t));
        const subjHits = manualTokens.filter((t) => subjLower.includes(t)).length;
        const relevanceScore = subjHits * 15 + matched.length * 6;
        if (cand.sessionYear) years.add(String(cand.sessionYear));
        const y = extractYearFromDate(cand.sittingDate);
        if (y) years.add(String(y));

        manualMatches.push({
          id: cand.id,
          house: cand.house,
          termNumber: cand.termNumber,
          sessionNumber: cand.sessionNumber,
          sessionYear: cand.sessionYear || y,
          sessionLabel: cand.sessionLabel,
          questionNumber: cand.questionNumber,
          questionType: cand.questionType,
          subject: cand.subject,
          ministry: cand.ministry,
          askedBy: cand.askedBy,
          sittingDate: cand.sittingDate,
          pdfUrl: cand.pdfUrl,
          docUrl: cand.docUrl,
          portalUrl: cand.portalUrl,
          matchKind: 'manual',
          matchReason:
            matched.length > 0 ? `Matches search: ${matched.join(', ')}` : `Matches "${manualTrim}"`,
          matchedTerms: matched,
          relevanceScore,
          excerpt: cand.questionText ? buildExcerpt(cand.questionText, matched[0] || manualTokens[0] || '') : undefined,
        });
      }
    }

    manualMatches.sort((a, b) => {
      if (b.relevanceScore !== a.relevanceScore) return b.relevanceScore - a.relevanceScore;
      return dotToSortable(b.sittingDate).localeCompare(dotToSortable(a.sittingDate));
    });

    return {
      topicTitle: seedProfile.topicTitle,
      seedTerms: seedProfile.queryTerms,
      corePhrases: seedProfile.corePhrases,
      exactMatches: [],
      broaderMatches: [],
      manualMatches: manualMatches.slice(0, 30),
      searchedSessions: {
        lsSessions: lsSessionCount,
        rsSessions: discovered.rajyaSabha.sessions.length,
        totalDocsScanned: seenKeys.size,
        yearsCovered: Array.from(years).sort().reverse(),
      },
      generatedAt: new Date().toISOString(),
    };
  }

  // Automatic cross-house, cross-session, cross-year discovery
  const queryTerms = seedProfile.queryTerms.slice(0, 3);
  if (queryTerms.length === 0) {
    return {
      topicTitle: seedProfile.topicTitle,
      seedTerms: [],
      corePhrases: [],
      exactMatches: [],
      broaderMatches: [],
      searchedSessions: {
        lsSessions: lsSessionCount,
        rsSessions: discovered.rajyaSabha.sessions.length,
        totalDocsScanned: 0,
        yearsCovered: [],
      },
      generatedAt: new Date().toISOString(),
    };
  }

  const fetchTasks: Array<Promise<SearchCandidate[]>> = [];
  for (const term of queryTerms) {
    fetchTasks.push(queryRajyaSabhaAllSessions(term, rsYearMap));
    for (const lsTermNum of lsTerms) {
      fetchTasks.push(queryLokSabhaTerm(lsTermNum, term, lsYearMap));
    }
  }

  const results = await Promise.all(fetchTasks);
  const poolMap = new Map<string, SearchCandidate>();
  const seenSubjects = new Set<string>();

  for (const list of results) {
    for (const cand of list) {
      const candSan = cand.id.replace(/[^a-zA-Z0-9_-]/g, '_');
      if (candSan === seedIdSanitized || excludedSet.has(candSan)) continue;
      // Also guard against identical seed match if ID format differed slightly
      if (
        cand.house === params.seed.house &&
        cand.subject.trim().toLowerCase() === params.seed.subject.trim().toLowerCase() &&
        normalizeDateToken(cand.sittingDate) === normalizeDateToken(params.seed.sittingDate || '')
      ) {
        continue;
      }
      if (seedNormalizedKey && cand.id === params.seed.id) continue;

      const dKey = makeDedupeKey(cand);
      const subjKey = `${cand.house}:${cand.sittingDate}:${cand.subject.toLowerCase().slice(0, 56)}`;
      if (poolMap.has(dKey) || seenSubjects.has(subjKey)) continue;
      poolMap.set(dKey, cand);
      seenSubjects.add(subjKey);
    }
  }

  const exactMatches: RelatedDocumentResult[] = [];
  const broaderMatches: RelatedDocumentResult[] = [];
  const years = new Set<string>();

  for (const cand of poolMap.values()) {
    const scored = scoreAndClassifyCandidate(cand, seedProfile);
    if (!scored.matchKind) continue;

    const y = cand.sessionYear || extractYearFromDate(cand.sittingDate);
    if (y) years.add(String(y));

    const out: RelatedDocumentResult = {
      id: cand.id,
      house: cand.house,
      termNumber: cand.termNumber,
      sessionNumber: cand.sessionNumber,
      sessionYear: y,
      sessionLabel: cand.sessionLabel,
      questionNumber: cand.questionNumber,
      questionType: cand.questionType,
      subject: cand.subject,
      ministry: cand.ministry,
      askedBy: cand.askedBy,
      sittingDate: cand.sittingDate,
      pdfUrl: cand.pdfUrl,
      docUrl: cand.docUrl,
      portalUrl: cand.portalUrl,
      matchKind: scored.matchKind,
      matchReason: scored.reason,
      matchedTerms: scored.matchedTerms,
      relevanceScore: scored.score,
      excerpt: scored.excerpt,
    };

    if (scored.matchKind === 'exact') {
      exactMatches.push(out);
    } else {
      broaderMatches.push(out);
    }
  }

  const sortResults = (a: RelatedDocumentResult, b: RelatedDocumentResult) => {
    if (b.relevanceScore !== a.relevanceScore) return b.relevanceScore - a.relevanceScore;
    return dotToSortable(b.sittingDate).localeCompare(dotToSortable(a.sittingDate));
  };

  exactMatches.sort(sortResults);
  broaderMatches.sort(sortResults);

  return {
    topicTitle: seedProfile.topicTitle,
    seedTerms: queryTerms,
    corePhrases: seedProfile.corePhrases,
    exactMatches: exactMatches.slice(0, 30),
    broaderMatches: broaderMatches.slice(0, 30),
    searchedSessions: {
      lsSessions: lsSessionCount,
      rsSessions: discovered.rajyaSabha.sessions.length,
      totalDocsScanned: poolMap.size,
      yearsCovered: Array.from(years).sort().reverse(),
    },
    generatedAt: new Date().toISOString(),
  };
}
