import * as cheerio from 'cheerio';
import type {
  ParliamentHouse,
  QuestionRecord,
  QuestionType,
  SessionInfo,
  SessionsDiscoveryResponse,
} from '../src/types/parliament.ts';

const ALLOWED_HOSTS = new Set([
  'sansad.in',
  'www.sansad.in',
  'rsdoc.nic.in',
]);

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://sansad.in/',
};

const MAX_DOC_BYTES = 25 * 1024 * 1024; // 25 MB cap per file

export function assertAllowedOfficialUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid official portal URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS URLs are permitted for official portal fetches');
  }
  const host = parsed.hostname.toLowerCase();
  const isAllowed = ALLOWED_HOSTS.has(host) || host.endsWith('.sansad.in');
  if (!isAllowed) {
    throw new Error(`Disallowed host for parliamentary fetch: ${host}`);
  }
  return parsed;
}

function cleanText(raw: unknown): string {
  if (raw == null) return '';
  return String(raw).replace(/\s+/g, ' ').trim();
}

function stripHtmlToText(raw: unknown): string | null {
  if (raw == null) return null;
  const str = String(raw).trim();
  if (!str) return null;
  const $ = cheerio.load(str);
  const text = $.text().replace(/\r?\n\s*\r?\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  return text || null;
}

function extractYearFromDate(dateStr: string | undefined): number {
  if (!dateStr) return new Date().getFullYear();
  const match = dateStr.match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : new Date().getFullYear();
}

export function normalizeDateToken(raw: string): string {
  const cleaned = cleanText(raw);
  const parts = cleaned.split(/[./-]/);
  if (parts.length === 3) {
    const [a, b, c] = parts;
    if (a.length <= 2 && b.length <= 2 && c.length === 4) {
      return `${a.padStart(2, '0')}.${b.padStart(2, '0')}.${c}`;
    }
    if (a.length === 4 && b.length <= 2 && c.length <= 2) {
      return `${c.padStart(2, '0')}.${b.padStart(2, '0')}.${a}`;
    }
  }
  return cleaned;
}

export function dateTokenToIso(token: string): string {
  const parts = normalizeDateToken(token).split('.');
  if (parts.length === 3 && parts[2].length === 4) {
    return `${parts[2]}-${parts[1]}-${parts[0]}`;
  }
  return token;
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

export function classifyFailureCategory(errorMessage: string): string {
  const lower = errorMessage.toLowerCase();
  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('quota')) {
    return 'Rate limit / quota (429)';
  }
  if (lower.includes('404')) return 'File not found (HTTP 404)';
  if (lower.includes('403')) return 'Access blocked (HTTP 403)';
  if (lower.includes('abort') || lower.includes('timeout') || lower.includes('timed out')) {
    return 'Download timeout';
  }
  if (lower.includes('scanned image-only') || lower.includes('no selectable text')) {
    return 'Scanned image-only PDF';
  }
  if (lower.includes('no downloadable') || lower.includes('no official english answer')) {
    return 'No official file published';
  }
  if (lower.includes('not return a valid pdf') || lower.includes('invalid') || lower.includes('empty or unreadable')) {
    return 'Corrupt or non-PDF response';
  }
  if (lower.includes('exceeds')) return 'File exceeds 25 MB limit';
  return 'Other fetch/parse error';
}

async function fetchJsonWithRetry(url: string, timeoutMs = 25000, retries = 2): Promise<unknown> {
  const safeUrl = assertAllowedOfficialUrl(url).toString();
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(safeUrl, {
        headers: DEFAULT_HEADERS,
        signal: controller.signal,
        redirect: 'follow',
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${new URL(safeUrl).hostname}`);
      }
      if (response.url) {
        assertAllowedOfficialUrl(response.url);
      }
      return await response.json();
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Failed to reach official Parliament portal');
}

function dotToSortableKey(dot: string): string {
  const parts = normalizeDateToken(dot).split('.');
  if (parts.length === 3 && parts[2].length === 4) {
    return `${parts[2]}${parts[1].padStart(2, '0')}${parts[0].padStart(2, '0')}`;
  }
  return '';
}

function dotToSlashDate(dot: string): string {
  return normalizeDateToken(dot).replace(/\./g, '/');
}

function getTodayIstKey(): string {
  // en-CA yields YYYY-MM-DD in Asia/Kolkata reliably across server timezones
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return formatted.replace(/-/g, '');
}

function computeSessionDateMeta(
  rawSittingDates: string[],
  sessionPeriod?: string,
): {
  sortedDescDates: string[];
  firstSittingDate?: string;
  lastSittingDate?: string;
  isOngoing: boolean;
  year: number;
} {
  const uniqueMap = new Map<string, string>();
  for (const raw of rawSittingDates) {
    const normalized = normalizeDateToken(raw);
    const key = dotToSortableKey(normalized);
    if (key.length === 8) {
      uniqueMap.set(key, normalized);
    }
  }

  const keysAsc = Array.from(uniqueMap.keys()).sort();
  const sortedDescDates = keysAsc
    .slice()
    .reverse()
    .map((k) => uniqueMap.get(k) as string);

  let firstKey = keysAsc[0] || '';
  let lastKey = keysAsc[keysAsc.length - 1] || '';
  let firstSittingDate = firstKey ? dotToSlashDate(uniqueMap.get(firstKey) as string) : undefined;
  let lastSittingDate = lastKey ? dotToSlashDate(uniqueMap.get(lastKey) as string) : undefined;

  // Fallback ONLY to official sessionPeriod string if portal returned no individual sittingDates
  if ((!firstSittingDate || !lastSittingDate) && sessionPeriod) {
    const periodTokens = sessionPeriod.match(/\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b/g) || [];
    const periodMap = new Map<string, string>();
    for (const tok of periodTokens) {
      const norm = normalizeDateToken(tok);
      const k = dotToSortableKey(norm);
      if (k.length === 8) periodMap.set(k, norm);
    }
    const pKeys = Array.from(periodMap.keys()).sort();
    if (pKeys.length > 0) {
      firstKey = pKeys[0];
      lastKey = pKeys[pKeys.length - 1];
      firstSittingDate = dotToSlashDate(periodMap.get(firstKey) as string);
      lastSittingDate = dotToSlashDate(periodMap.get(lastKey) as string);
    }
  }

  const todayIst = getTodayIstKey();
  const isOngoing = Boolean(
    firstKey &&
      lastKey &&
      firstKey <= todayIst &&
      todayIst <= lastKey,
  );

  const year =
    lastSittingDate
      ? extractYearFromDate(lastSittingDate)
      : firstSittingDate
        ? extractYearFromDate(firstSittingDate)
        : 0;

  return {
    sortedDescDates,
    firstSittingDate,
    lastSittingDate,
    isOngoing,
    year,
  };
}

let cachedSessions: { data: SessionsDiscoveryResponse; expiresAt: number } | null = null;
const SESSIONS_CACHE_TTL_MS = 10 * 60 * 1000;

interface QaVerificationResult {
  total: number;
  oldestDot?: string;
  newestDot?: string;
  exactDescDates?: string[];
}

async function verifyLokSabhaSessionQa(
  termNumber: number,
  sessionNumber: number,
): Promise<QaVerificationResult | null> {
  try {
    const base =
      `https://sansad.in/api_ls/question/qetFilteredQuestionsAns` +
      `?loksabhaNo=${encodeURIComponent(String(termNumber))}` +
      `&sessionNumber=${encodeURIComponent(String(sessionNumber))}&locale=en`;

    // Fast pageSize=1 probe gives exact totalRecordSize and newest published Q&A date
    const p1Raw = await fetchJsonWithRetry(`${base}&pageNo=1&pageSize=1`, 15000, 1);
    const blk1 = Array.isArray(p1Raw) ? p1Raw[0] : null;
    const total = Number(blk1?.totalRecordSize) || 0;
    if (total <= 0) {
      return { total: 0 };
    }

    const firstDateRaw = cleanText(blk1?.listOfQuestions?.[0]?.date);
    let newestDot = firstDateRaw ? normalizeDateToken(firstDateRaw) : undefined;
    let oldestDot = newestDot;

    if (total > 1) {
      const pLastRaw = await fetchJsonWithRetry(`${base}&pageNo=${total}&pageSize=1`, 15000, 1);
      const lastDateRaw = cleanText(
        Array.isArray(pLastRaw) ? pLastRaw[0]?.listOfQuestions?.[0]?.date : '',
      );
      if (lastDateRaw) oldestDot = normalizeDateToken(lastDateRaw);
    }

    // For smaller/ongoing sessions (<= 1000 Q&As), scan exact unique Q&A dates directly
    let exactDescDates: string[] | undefined;
    if (total <= 1000) {
      const pages = Math.max(1, Math.ceil(total / 100));
      const dateMap = new Map<string, string>();
      const pageBlocks = await Promise.all(
        Array.from({ length: pages }, (_v, idx) =>
          fetchJsonWithRetry(`${base}&pageNo=${idx + 1}&pageSize=100`, 18000, 1).catch(() => null),
        ),
      );
      for (const blk of pageBlocks) {
        const list = Array.isArray(blk) ? blk[0]?.listOfQuestions : null;
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          const d = normalizeDateToken(cleanText(item?.date));
          const k = dotToSortableKey(d);
          if (k.length === 8) dateMap.set(k, d);
        }
      }
      if (dateMap.size > 0) {
        const keysAsc = Array.from(dateMap.keys()).sort();
        oldestDot = dateMap.get(keysAsc[0]);
        newestDot = dateMap.get(keysAsc[keysAsc.length - 1]);
        exactDescDates = keysAsc
          .slice()
          .reverse()
          .map((k) => dateMap.get(k) as string);
      }
    }

    return { total, oldestDot, newestDot, exactDescDates };
  } catch {
    return null;
  }
}

async function verifyRajyaSabhaSessionQa(
  sessionNumber: number,
): Promise<QaVerificationResult | null> {
  try {
    const whereClause = `ses_no=${sessionNumber}`;
    const url = `https://rsdoc.nic.in/Question/Search_Questions?whereclause=${encodeURIComponent(whereClause)}`;
    const raw = await fetchJsonWithRetry(url, 22000, 1);
    if (!Array.isArray(raw)) return null;
    if (raw.length === 0) return { total: 0 };

    const dateMap = new Map<string, string>();
    for (const item of raw) {
      const d = normalizeDateToken(cleanText(item?.ans_date));
      const k = dotToSortableKey(d);
      if (k.length === 8) dateMap.set(k, d);
    }
    const keysAsc = Array.from(dateMap.keys()).sort();
    const exactDescDates = keysAsc
      .slice()
      .reverse()
      .map((k) => dateMap.get(k) as string);

    return {
      total: raw.length,
      oldestDot: keysAsc.length > 0 ? dateMap.get(keysAsc[0]) : undefined,
      newestDot: keysAsc.length > 0 ? dateMap.get(keysAsc[keysAsc.length - 1]) : undefined,
      exactDescDates,
    };
  } catch {
    return null;
  }
}

export async function discoverSessions(forceRefresh = false): Promise<SessionsDiscoveryResponse> {
  if (!forceRefresh && cachedSessions && Date.now() < cachedSessions.expiresAt) {
    return cachedSessions.data;
  }

  const warnings: string[] = [];

  // Run Lok Sabha and Rajya Sabha official discoveries in parallel
  const lsTask = (async () => {
    const lsTerms: Array<{ termNumber: number; sessions: SessionInfo[] }> = [];
    let lsLatestTerm = 18;
    let lsLatestSession: SessionInfo | null = null;

    try {
      const raw = await fetchJsonWithRetry(
        'https://sansad.in/api_ls/business/AllLoksabhaAndSessionDates',
        20000,
      );
      if (Array.isArray(raw)) {
        for (const termEntry of raw) {
          const termNum = Number(termEntry?.loksabha);
          if (!Number.isFinite(termNum) || !Array.isArray(termEntry?.sessions)) continue;
          const sessions: SessionInfo[] = termEntry.sessions
            .map((s: Record<string, unknown>) => {
              const sessionNumber = Number(s?.sessionNo);
              if (!Number.isFinite(sessionNumber)) return null;
              const periods = Array.isArray(s?.sessionPeriod)
                ? s.sessionPeriod.map((p) => cleanText(p)).filter(Boolean)
                : [];
              const sessionPeriod = periods.join(', ') || undefined;
              const rawDates = Array.isArray(s?.dates)
                ? s.dates.map((d) => String(d)).filter(Boolean)
                : [];
              const meta = computeSessionDateMeta(rawDates, sessionPeriod);
              const info: SessionInfo = {
                house: 'LS',
                termNumber: termNum,
                sessionNumber,
                sessionLabel: `${termNum}th Lok Sabha · Session ${sessionNumber}`,
                sessionPeriod,
                firstSittingDate: meta.firstSittingDate,
                lastSittingDate: meta.lastSittingDate,
                isOngoing: meta.isOngoing,
                qaVerified: false,
                year: meta.year,
                sittingDates: meta.sortedDescDates,
                sourceUrl: 'https://sansad.in/ls/questions/questions-and-answers',
              };
              return info;
            })
            .filter((x: SessionInfo | null): x is SessionInfo => x !== null)
            .sort((a: SessionInfo, b: SessionInfo) => b.sessionNumber - a.sessionNumber);

          lsTerms.push({ termNumber: termNum, sessions });
        }

        lsTerms.sort((a, b) => b.termNumber - a.termNumber);

        // Verify actual published Q&A totals and date bounds for the latest 2 Lok Sabha terms (e.g. 18th & 17th)
        for (const term of lsTerms.slice(0, 2)) {
          const verifiedSessions: SessionInfo[] = [];
          for (let i = 0; i < term.sessions.length; i += 5) {
            const batch = term.sessions.slice(i, i + 5);
            const results = await Promise.all(
              batch.map((s) => verifyLokSabhaSessionQa(term.termNumber, s.sessionNumber)),
            );
            for (let j = 0; j < batch.length; j++) {
              const s = batch[j];
              const qa = results[j];
              if (!qa) {
                // Keep business calendar metadata if Q&A check transiently timed out
                verifiedSessions.push(s);
                continue;
              }
              if (qa.total <= 0) {
                // Exclude sessions with ZERO published Q&As (e.g., 18th LS Session 1, 17th LS Session 13)
                continue;
              }

              const oldestKey = qa.oldestDot ? dotToSortableKey(qa.oldestDot) : '';
              const newestKey = qa.newestDot ? dotToSortableKey(qa.newestDot) : '';
              let filteredDates = s.sittingDates;
              if (qa.exactDescDates && qa.exactDescDates.length > 0) {
                filteredDates = qa.exactDescDates;
              } else if (oldestKey && newestKey) {
                const inside = new Map<string, string>();
                for (const d of s.sittingDates) {
                  const k = dotToSortableKey(d);
                  if (k >= oldestKey && k <= newestKey) inside.set(k, d);
                }
                if (qa.oldestDot) inside.set(oldestKey, qa.oldestDot);
                if (qa.newestDot) inside.set(newestKey, qa.newestDot);
                filteredDates = Array.from(inside.keys())
                  .sort()
                  .reverse()
                  .map((k) => inside.get(k) as string);
              }

              const firstSittingDate = qa.oldestDot ? dotToSlashDate(qa.oldestDot) : s.firstSittingDate;
              const lastSittingDate = qa.newestDot ? dotToSlashDate(qa.newestDot) : s.lastSittingDate;
              const year = lastSittingDate ? extractYearFromDate(lastSittingDate) : s.year;

              verifiedSessions.push({
                ...s,
                firstSittingDate,
                lastSittingDate,
                sessionPeriod:
                  firstSittingDate && lastSittingDate
                    ? firstSittingDate === lastSittingDate
                      ? firstSittingDate
                      : `${firstSittingDate} to ${lastSittingDate}`
                    : s.sessionPeriod,
                year,
                questionCount: qa.total,
                qaVerified: true,
                sittingDates: filteredDates,
              });
            }
          }
          term.sessions = verifiedSessions.sort((a, b) => b.sessionNumber - a.sessionNumber);
        }

        if (lsTerms.length > 0) {
          lsLatestTerm = lsTerms[0].termNumber;
          lsLatestSession = lsTerms[0].sessions[0] || null;
        }
      }
    } catch (err) {
      warnings.push(`Lok Sabha session auto-detection failed: ${err instanceof Error ? err.message : String(err)}`);
    }

    return { latestTerm: lsLatestTerm, latestSession: lsLatestSession, terms: lsTerms.slice(0, 6) };
  })();

  const rsTask = (async () => {
    const rsSessions: SessionInfo[] = [];
    let rsLatestSession: SessionInfo | null = null;

    try {
      const rawList = await fetchJsonWithRetry(
        'https://sansad.in/api_rs/business/getSessionsList?docType=SQ',
        20000,
      );
      const sessionNums: number[] = Array.isArray(rawList)
        ? rawList
            .map((item: Record<string, unknown>) => Number(item?.session))
            .filter((n) => Number.isFinite(n) && n > 0)
            .sort((a, b) => b - a)
            .slice(0, 30)
        : [];

      // Fetch business sitting dates (for ongoing check + historical fallback) and exact Q&A dates for top 8 sessions in parallel
      const datesMap = new Map<number, string[]>();
      const qaMap = new Map<number, QaVerificationResult>();
      const verifyTargets = sessionNums.slice(0, 8);

      const bizPromise = (async () => {
        for (let i = 0; i < sessionNums.length; i += 6) {
          await Promise.all(
            sessionNums.slice(i, i + 6).map(async (sessionNo) => {
              try {
                const dRaw = await fetchJsonWithRetry(
                  `https://sansad.in/api_rs/business/sessionDates?session=${encodeURIComponent(String(sessionNo))}`,
                  12000,
                  1,
                );
                if (Array.isArray(dRaw) && dRaw[0] && Array.isArray(dRaw[0].sittingDates)) {
                  datesMap.set(
                    sessionNo,
                    dRaw[0].sittingDates.map((d: unknown) => String(d)).filter(Boolean),
                  );
                }
              } catch {
                // Leave empty rather than inventing dates
              }
            }),
          );
        }
      })();

      const qaPromise = (async () => {
        for (let i = 0; i < verifyTargets.length; i += 4) {
          await Promise.all(
            verifyTargets.slice(i, i + 4).map(async (sessionNo) => {
              const res = await verifyRajyaSabhaSessionQa(sessionNo);
              if (res) qaMap.set(sessionNo, res);
            }),
          );
        }
      })();

      await Promise.all([bizPromise, qaPromise]);

      for (const sessionNumber of sessionNums) {
        const bizMeta = computeSessionDateMeta(datesMap.get(sessionNumber) || []);
        const qa = qaMap.get(sessionNumber);

        if (qa && qa.total <= 0) {
          // Exclude any session with ZERO actual Q&A records
          continue;
        }

        if (qa && qa.exactDescDates && qa.exactDescDates.length > 0) {
          const firstSittingDate = qa.oldestDot ? dotToSlashDate(qa.oldestDot) : bizMeta.firstSittingDate;
          const lastSittingDate = qa.newestDot ? dotToSlashDate(qa.newestDot) : bizMeta.lastSittingDate;
          const year = lastSittingDate ? extractYearFromDate(lastSittingDate) : bizMeta.year;
          rsSessions.push({
            house: 'RS',
            sessionNumber,
            sessionLabel: `Rajya Sabha · Session ${sessionNumber}`,
            sessionPeriod:
              firstSittingDate && lastSittingDate
                ? firstSittingDate === lastSittingDate
                  ? firstSittingDate
                  : `${firstSittingDate} to ${lastSittingDate}`
                : undefined,
            firstSittingDate,
            lastSittingDate,
            // Ongoing status strictly comes from official sitting calendar vs today (IST)
            isOngoing: bizMeta.isOngoing,
            questionCount: qa.total,
            qaVerified: true,
            year,
            sittingDates: qa.exactDescDates,
            sourceUrl: 'https://sansad.in/rs/questions/questions-and-answers',
          });
        } else {
          rsSessions.push({
            house: 'RS',
            sessionNumber,
            sessionLabel: `Rajya Sabha · Session ${sessionNumber}`,
            sessionPeriod:
              bizMeta.firstSittingDate && bizMeta.lastSittingDate
                ? bizMeta.firstSittingDate === bizMeta.lastSittingDate
                  ? bizMeta.firstSittingDate
                  : `${bizMeta.firstSittingDate} to ${bizMeta.lastSittingDate}`
                : undefined,
            firstSittingDate: bizMeta.firstSittingDate,
            lastSittingDate: bizMeta.lastSittingDate,
            isOngoing: bizMeta.isOngoing,
            qaVerified: false,
            year: bizMeta.year,
            sittingDates: bizMeta.sortedDescDates,
            sourceUrl: 'https://sansad.in/rs/questions/questions-and-answers',
          });
        }
      }

      if (rsSessions.length > 0) {
        rsLatestSession = rsSessions[0];
      }
    } catch (err) {
      warnings.push(`Rajya Sabha session auto-detection failed: ${err instanceof Error ? err.message : String(err)}`);
    }

    return { latestSession: rsLatestSession, sessions: rsSessions };
  })();

  const [lokSabha, rajyaSabha] = await Promise.all([lsTask, rsTask]);

  const response: SessionsDiscoveryResponse = {
    lokSabha,
    rajyaSabha,
    detectedAt: new Date().toISOString(),
    warnings,
  };

  if (warnings.length === 0) {
    cachedSessions = { data: response, expiresAt: Date.now() + SESSIONS_CACHE_TTL_MS };
  }
  return response;
}

/**
 * Given a target sitting date, find matching Lok Sabha (term, session) and Rajya Sabha session(s).
 */
export function resolveSessionsForDate(
  discovered: SessionsDiscoveryResponse,
  rawDate: string,
): {
  lsMatch: SessionInfo | null;
  rsMatch: SessionInfo | null;
  normalizedDate: string;
} {
  const normalizedDate = normalizeDateToken(rawDate);
  let lsMatch: SessionInfo | null = null;
  for (const term of discovered.lokSabha.terms) {
    for (const s of term.sessions) {
      if (s.sittingDates.includes(normalizedDate)) {
        lsMatch = s;
        break;
      }
    }
    if (lsMatch) break;
  }

  let rsMatch: SessionInfo | null = null;
  for (const s of discovered.rajyaSabha.sessions) {
    if (s.sittingDates.includes(normalizedDate)) {
      rsMatch = s;
      break;
    }
  }

  return { lsMatch, rsMatch, normalizedDate };
}

export interface FetchIndexParams {
  house: ParliamentHouse;
  termNumber?: number;
  sessionNumber: number;
  sittingDate?: string;
  questionType?: string;
  ministry?: string;
  /** 0 or undefined means NO LIMIT — collect ALL matching records */
  maxDocs?: number;
  onPageProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}

export async function fetchLokSabhaQuestions(params: FetchIndexParams): Promise<QuestionRecord[]> {
  const termNumber = params.termNumber || 18;
  const sessionNumber = params.sessionNumber;
  const pageSize = 100;
  const dateFilter = params.sittingDate ? normalizeDateToken(params.sittingDate) : '';
  const typeFilter =
    params.questionType && params.questionType !== 'ALL' ? params.questionType.toUpperCase() : '';
  const ministryFilter = params.ministry ? params.ministry.trim().toLowerCase() : '';
  const limit = params.maxDocs && params.maxDocs > 0 ? params.maxDocs : 0;

  const results: QuestionRecord[] = [];
  let totalReported = 0;
  let totalPages = 1;

  const processList = (list: Record<string, unknown>[]) => {
    for (const item of list) {
      const qDate = normalizeDateToken(cleanText(item?.date));
      const qType = normalizeQuestionType(item?.type);
      const qMinistry = cleanText(item?.ministry) || 'Unspecified Ministry';
      const qNo = cleanText(item?.quesNo);
      const subject = cleanText(item?.subjects) || 'Untitled Question';
      const members = Array.isArray(item?.member)
        ? item.member.map((m: unknown) => cleanText(m)).filter(Boolean)
        : [];
      const pdfUrl = toSafeOfficialUrl(item?.questionsFilePath);
      const docUrl = toSafeOfficialUrl(item?.questionsDocPath);

      if (dateFilter && qDate !== dateFilter) continue;
      if (typeFilter && qType !== typeFilter) continue;
      if (ministryFilter && !qMinistry.toLowerCase().includes(ministryFilter)) continue;

      // Include qType in ID so STARRED Q.20 and UNSTARRED Q.20 on the same date never collide!
      const record: QuestionRecord = {
        id: `LS-${termNumber}-${sessionNumber}-${qType}-${qNo}-${qDate.replace(/\./g, '')}`,
        house: 'LS',
        termNumber,
        sessionNumber,
        sessionLabel: `${termNumber}th Lok Sabha · Session ${sessionNumber}`,
        questionNumber: qNo,
        questionType: qType,
        subject,
        ministry: qMinistry,
        askedBy: members,
        sittingDate: qDate,
        questionText: stripHtmlToText(item?.questionText),
        answerText: stripHtmlToText(item?.answerText),
        pdfUrl,
        docUrl,
        portalUrl: 'https://sansad.in/ls/questions/questions-and-answers',
        status: pdfUrl || docUrl || item?.answerText ? 'indexed' : 'failed',
        errorMessage:
          !pdfUrl && !docUrl && !item?.answerText
            ? 'No official English answer PDF or DOCX published yet'
            : undefined,
      };
      results.push(record);
    }
  };

  const fetchLsPage = async (pageNo: number) => {
    const url =
      `https://sansad.in/api_ls/question/qetFilteredQuestionsAns` +
      `?loksabhaNo=${encodeURIComponent(String(termNumber))}` +
      `&sessionNumber=${encodeURIComponent(String(sessionNumber))}` +
      `&pageNo=${pageNo}&locale=en&pageSize=${pageSize}`;
    const raw = await fetchJsonWithRetry(url, 25000, 2);
    const block = Array.isArray(raw) ? raw[0] : null;
    const list = Array.isArray(block?.listOfQuestions) ? (block.listOfQuestions as Record<string, unknown>[]) : [];
    const total = Number(block?.totalRecordSize) || 0;
    return { list, total };
  };

  // Page 1 reveals exact totalRecordSize
  if (!params.signal?.aborted) {
    const first = await fetchLsPage(1);
    totalReported = first.total;
    totalPages = Math.max(1, Math.min(200, Math.ceil(totalReported / pageSize)));
    processList(first.list);
    params.onPageProgress?.(results.length, totalReported || results.length);

    const earlyStop =
      first.list.length === 0 ||
      totalPages <= 1 ||
      (limit > 0 && results.length >= limit && !dateFilter && !ministryFilter && !typeFilter);

    if (!earlyStop) {
      const remainingPages: number[] = [];
      for (let p = 2; p <= totalPages; p++) remainingPages.push(p);

      for (let i = 0; i < remainingPages.length; i += 3) {
        if (params.signal?.aborted) break;
        const batch = remainingPages.slice(i, i + 3);
        const batchResults = await Promise.all(batch.map((p) => fetchLsPage(p)));
        let emptySeen = false;
        for (const res of batchResults) {
          if (res.list.length === 0) {
            emptySeen = true;
            continue;
          }
          processList(res.list);
        }
        params.onPageProgress?.(results.length, totalReported || results.length);
        if (emptySeen) break;
        if (limit > 0 && results.length >= limit && !dateFilter && !ministryFilter && !typeFilter) {
          break;
        }
      }
    }
  }

  // Deduplicate safely by composite key (includes qType!)
  const seen = new Set<string>();
  const deduped: QuestionRecord[] = [];
  for (const r of results) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    deduped.push(r);
  }

  return limit > 0 ? deduped.slice(0, limit) : deduped;
}

export async function fetchRajyaSabhaQuestions(params: FetchIndexParams): Promise<QuestionRecord[]> {
  const sessionNumber = Number(params.sessionNumber);
  if (!Number.isInteger(sessionNumber) || sessionNumber <= 0) {
    throw new Error('Invalid Rajya Sabha session number');
  }

  const whereClause = `ses_no=${sessionNumber}`;
  const url = `https://rsdoc.nic.in/Question/Search_Questions?whereclause=${encodeURIComponent(whereClause)}`;
  const raw = await fetchJsonWithRetry(url, 35000, 2);

  if (!Array.isArray(raw)) {
    throw new Error('Unexpected response format from Rajya Sabha questions endpoint');
  }

  const dateFilter = params.sittingDate ? normalizeDateToken(params.sittingDate) : '';
  const typeFilter =
    params.questionType && params.questionType !== 'ALL' ? params.questionType.toUpperCase() : '';
  const ministryFilter = params.ministry ? params.ministry.trim().toLowerCase() : '';
  const limit = params.maxDocs && params.maxDocs > 0 ? params.maxDocs : 0;

  const results: QuestionRecord[] = [];
  for (const item of raw) {
    const qDate = normalizeDateToken(cleanText(item?.ans_date));
    const qType = normalizeQuestionType(item?.qtype);
    const qMinistry = cleanText(item?.min_name) || 'Unspecified Ministry';
    const qNoRaw = item?.qno != null ? String(Math.round(Number(item.qno))) : '';
    const qNo = qNoRaw && qNoRaw !== 'NaN' ? qNoRaw : cleanText(item?.qslno);
    const subject = cleanText(item?.qtitle) || 'Untitled Question';
    const prefix = cleanText(item?.shri);
    const mpName = cleanText(item?.name);
    const askedBy = mpName ? [prefix ? `${prefix} ${mpName}` : mpName] : [];
    const pdfUrl = toSafeOfficialUrl(item?.files || item?.eng_file_dsp);

    if (dateFilter && qDate !== dateFilter) continue;
    if (typeFilter && qType !== typeFilter) continue;
    if (ministryFilter && !qMinistry.toLowerCase().includes(ministryFilter)) continue;

    results.push({
      id: `RS-${sessionNumber}-${qType}-${qNo}-${qDate.replace(/\./g, '')}`,
      house: 'RS',
      sessionNumber,
      sessionLabel: `Rajya Sabha · Session ${sessionNumber}`,
      questionNumber: qNo,
      questionType: qType,
      subject,
      ministry: qMinistry,
      askedBy,
      sittingDate: qDate,
      questionText: stripHtmlToText(item?.qn_text),
      answerText: stripHtmlToText(item?.ans_text),
      pdfUrl,
      docUrl: null,
      portalUrl: 'https://sansad.in/rs/questions/questions-and-answers',
      status: pdfUrl || item?.ans_text ? 'indexed' : 'failed',
      errorMessage:
        !pdfUrl && !item?.ans_text ? 'No official English answer PDF published yet' : undefined,
    });
  }

  // Deduplicate safely
  const seen = new Set<string>();
  const deduped = results.filter((r) => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    return true;
  });

  deduped.sort((a, b) => {
    const da = a.sittingDate.split('.').reverse().join('');
    const db = b.sittingDate.split('.').reverse().join('');
    if (da !== db) return db.localeCompare(da);
    return Number(a.questionNumber) - Number(b.questionNumber);
  });

  params.onPageProgress?.(deduped.length, raw.length);

  return limit > 0 ? deduped.slice(0, limit) : deduped;
}

async function fetchBinaryWithRetry(
  rawUrl: string,
  kind: 'pdf' | 'docx',
  signal?: AbortSignal,
): Promise<Buffer> {
  const safeUrl = assertAllowedOfficialUrl(rawUrl).toString();
  let lastError: unknown;

  for (let attempt = 0; attempt <= 2; attempt++) {
    if (signal?.aborted) throw new Error('Aborted');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      // IMPORTANT: Use GET (never HEAD — sansad.in returns HTTP 403 for HEAD requests!)
      const response = await fetch(safeUrl, {
        method: 'GET',
        headers: {
          'User-Agent': DEFAULT_HEADERS['User-Agent'],
          Accept:
            kind === 'pdf'
              ? 'application/pdf,application/octet-stream,*/*'
              : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/octet-stream,*/*',
          Referer: 'https://sansad.in/',
        },
        signal: controller.signal,
        redirect: 'follow',
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} downloading official ${kind.toUpperCase()}`);
      }
      if (response.url) {
        assertAllowedOfficialUrl(response.url);
      }

      const contentLength = Number(response.headers.get('content-length') || 0);
      if (contentLength > MAX_DOC_BYTES) {
        throw new Error(`Official ${kind.toUpperCase()} exceeds 25 MB limit`);
      }

      const arrayBuf = await response.arrayBuffer();
      if (arrayBuf.byteLength > MAX_DOC_BYTES) {
        throw new Error(`Official ${kind.toUpperCase()} exceeds 25 MB limit`);
      }

      const buffer = Buffer.from(arrayBuf);
      if (kind === 'pdf') {
        const magic = buffer.subarray(0, 5).toString('ascii');
        if (magic !== '%PDF-') {
          throw new Error('Official endpoint did not return a valid PDF document');
        }
      } else {
        // DOCX is a ZIP container starting with PK
        if (buffer.byteLength < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
          throw new Error('Official endpoint did not return a valid DOCX document');
        }
      }
      return buffer;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (signal?.aborted || msg.includes('404') || msg.includes('exceeds')) {
        throw err;
      }
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Failed to download ${kind.toUpperCase()}`);
}

export function fetchOfficialPdfBuffer(pdfUrl: string, signal?: AbortSignal): Promise<Buffer> {
  return fetchBinaryWithRetry(pdfUrl, 'pdf', signal);
}

export function fetchOfficialDocxBuffer(docUrl: string, signal?: AbortSignal): Promise<Buffer> {
  return fetchBinaryWithRetry(docUrl, 'docx', signal);
}
