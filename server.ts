import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  assertAllowedOfficialUrl,
  classifyFailureCategory,
  discoverSessions,
  fetchLokSabhaQuestions,
  fetchOfficialDocxBuffer,
  fetchOfficialPdfBuffer,
  fetchRajyaSabhaQuestions,
  normalizeDateToken,
  resolveSessionsForDate,
} from './server/sansadClient.ts';
import {
  analyzeDocumentLocally,
  analyzePortalTextFallback,
} from './server/localExtractor.ts';
import { analyzeParliamentDocument } from './server/geminiAnalyzer.ts';
import { findRelatedParliamentDocuments } from './server/relatedSearch.ts';
import type { DataRichnessAnalysis, ParliamentHouse, QuestionRecord } from './src/types/parliament.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'parliamentary-data-research-assistant' });
});

app.get('/api/sessions', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const sessions = await discoverSessions(forceRefresh);
    res.json(sessions);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to reach official Parliament portals';
    res.status(502).json({ error: message });
  }
});

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length && !signal.aborted) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

/**
 * Downloads and analyzes a single record using official DOCX (preferred for LS — exact HTML tables)
 * or official PDF (pdfjs-dist coordinate-based table + text extraction), with cross-fallback and
 * zero API rate-limit ceiling.
 */
async function downloadAndAnalyzeLocally(
  record: QuestionRecord,
  signal?: AbortSignal,
): Promise<{ analysis: DataRichnessAnalysis; downloaded: boolean }> {
  const attempts: Array<{ kind: 'docx' | 'pdf'; url: string }> = [];
  if (record.docUrl) attempts.push({ kind: 'docx', url: record.docUrl });
  if (record.pdfUrl) attempts.push({ kind: 'pdf', url: record.pdfUrl });

  let downloaded = false;
  const errors: string[] = [];

  for (const attempt of attempts) {
    if (signal?.aborted) throw new Error('Aborted');
    try {
      const buffer =
        attempt.kind === 'docx'
          ? await fetchOfficialDocxBuffer(attempt.url, signal)
          : await fetchOfficialPdfBuffer(attempt.url, signal);
      downloaded = true;
      const analysis = await analyzeDocumentLocally({
        record,
        buffer,
        kind: attempt.kind,
      });
      return { analysis, downloaded };
    } catch (err) {
      if (signal?.aborted) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${attempt.kind.toUpperCase()}: ${msg}`);
    }
  }

  // Fallback to inline answerText/questionText if present on the portal response
  if (record.answerText && record.answerText.length >= 25) {
    return { analysis: analyzePortalTextFallback(record), downloaded };
  }

  const combined = errors.length > 0 ? errors.join(' | ') : 'No official English answer PDF or DOCX published yet';
  const error = new Error(combined) as Error & { downloaded?: boolean };
  error.downloaded = downloaded;
  throw error;
}

// SSE live research pipeline: supports Complete Session mode AND unlimited Date-Wise mode
app.get('/api/research/stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const abortController = new AbortController();
  const { signal } = abortController;

  const sendEvent = (event: string, data: unknown) => {
    if (res.writableEnded || signal.aborted) return;
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  req.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  const mode = String(req.query.mode || 'session').toLowerCase() === 'date' ? 'date' : 'session';
  const houseParam = String(req.query.house || 'BOTH').toUpperCase();
  let lsTerm = Number(req.query.lsTerm) || 18;
  let lsSession = Number(req.query.lsSession) || 0;
  let rsSession = Number(req.query.rsSession) || 0;
  const rawDate = String(req.query.sittingDate || req.query.date || '').trim();
  const sittingDate = rawDate ? normalizeDateToken(rawDate) : '';
  const questionType = String(req.query.questionType || 'ALL').toUpperCase();
  const ministry = String(req.query.ministry || '').trim();
  const requestedMax = Number(req.query.maxDocs);
  // IMPORTANT: In date mode, NEVER cap the number of documents. In session mode, 0 = ALL documents.
  const maxDocs =
    mode === 'date'
      ? 0
      : Number.isFinite(requestedMax) && requestedMax > 0
        ? Math.floor(requestedMax)
        : 0;

  if (!['LS', 'RS', 'BOTH'].includes(houseParam)) {
    sendEvent('error', { message: 'Invalid house selection. Choose LS, RS, or BOTH.' });
    res.end();
    return;
  }

  if (mode === 'date' && !sittingDate) {
    sendEvent('error', { message: 'Please select a valid sitting date.' });
    res.end();
    return;
  }

  try {
    const warnings: string[] = [];
    const resolvedParts: string[] = [];
    let discoveredMeta: Awaited<ReturnType<typeof discoverSessions>> | null = null;

    // Resolve matching session(s) automatically for date mode or missing session numbers
    if (mode === 'date' || !lsSession || !rsSession) {
      sendEvent('status', {
        phase: 'discovering',
        message:
          mode === 'date'
            ? `Matching Parliament session(s) for ${sittingDate}…`
            : 'Detecting latest Parliament sessions from sansad.in…',
      });
      const discovered = await discoverSessions();
      discoveredMeta = discovered;

      if (mode === 'date') {
        const matched = resolveSessionsForDate(discovered, sittingDate);
        if (houseParam === 'LS' || houseParam === 'BOTH') {
          if (matched.lsMatch) {
            lsTerm = matched.lsMatch.termNumber || lsTerm;
            lsSession = matched.lsMatch.sessionNumber;
            resolvedParts.push(`${lsTerm}th LS S${lsSession}`);
          } else {
            lsSession = 0;
            warnings.push(`No Lok Sabha sitting found on ${sittingDate} in recent discovered terms.`);
          }
        }
        if (houseParam === 'RS' || houseParam === 'BOTH') {
          if (matched.rsMatch) {
            rsSession = matched.rsMatch.sessionNumber;
            resolvedParts.push(`RS S${rsSession}`);
          } else {
            rsSession = 0;
            warnings.push(`No Rajya Sabha sitting found on ${sittingDate} in recent discovered sessions.`);
          }
        }
      } else {
        if ((houseParam === 'LS' || houseParam === 'BOTH') && !lsSession) {
          lsTerm = discovered.lokSabha.latestSession?.termNumber || lsTerm;
          lsSession = discovered.lokSabha.latestSession?.sessionNumber || 0;
        }
        if ((houseParam === 'RS' || houseParam === 'BOTH') && !rsSession) {
          rsSession = discovered.rajyaSabha.latestSession?.sessionNumber || 0;
        }
      }
    }

    if (mode === 'session') {
      if ((houseParam === 'LS' || houseParam === 'BOTH') && lsSession) {
        resolvedParts.push(`${lsTerm}th LS S${lsSession}`);
      }
      if ((houseParam === 'RS' || houseParam === 'BOTH') && rsSession) {
        resolvedParts.push(`RS S${rsSession}`);
      }
    }

    const perHouseLimit =
      maxDocs > 0 ? (houseParam === 'BOTH' ? Math.ceil(maxDocs / 2) : maxDocs) : 0;

    const collected: QuestionRecord[] = [];

    const indexTasks: Array<Promise<QuestionRecord[]>> = [];

    if ((houseParam === 'LS' || houseParam === 'BOTH') && lsSession && !signal.aborted) {
      sendEvent('status', {
        phase: 'indexing',
        message: `Collecting ALL Lok Sabha (${lsTerm}th · Session ${lsSession}${sittingDate ? ` · ${sittingDate}` : ''}) questions…`,
      });
      indexTasks.push(
        fetchLokSabhaQuestions({
          house: 'LS',
          termNumber: lsTerm,
          sessionNumber: lsSession,
          sittingDate,
          questionType,
          ministry,
          maxDocs: perHouseLimit,
          signal,
          onPageProgress: (loaded, total) => {
            sendEvent('status', {
              phase: 'indexing',
              message: `Lok Sabha: matched ${loaded} questions (scanned of ${total} in session)…`,
            });
          },
        }).catch((err) => {
          warnings.push(`Lok Sabha fetch error: ${err instanceof Error ? err.message : String(err)}`);
          return [];
        }),
      );
    }

    if ((houseParam === 'RS' || houseParam === 'BOTH') && rsSession && !signal.aborted) {
      sendEvent('status', {
        phase: 'indexing',
        message: `Collecting ALL Rajya Sabha (Session ${rsSession}${sittingDate ? ` · ${sittingDate}` : ''}) questions…`,
      });
      indexTasks.push(
        fetchRajyaSabhaQuestions({
          house: 'RS',
          sessionNumber: rsSession,
          sittingDate,
          questionType,
          ministry,
          maxDocs: perHouseLimit,
          signal,
          onPageProgress: (loaded, total) => {
            sendEvent('status', {
              phase: 'indexing',
              message: `Rajya Sabha: matched ${loaded} questions (of ${total} in session)…`,
            });
          },
        }).catch((err) => {
          warnings.push(`Rajya Sabha fetch error: ${err instanceof Error ? err.message : String(err)}`);
          return [];
        }),
      );
    }

    const fetchedGroups = await Promise.all(indexTasks);
    for (const group of fetchedGroups) {
      collected.push(...group);
    }

    if (signal.aborted) {
      res.end();
      return;
    }

    // Attach official session year from discovered portal metadata when available
    try {
      if (!discoveredMeta) {
        discoveredMeta = await discoverSessions();
      }
      const lsYearMap = new Map<string, number>();
      for (const term of discoveredMeta.lokSabha.terms) {
        for (const s of term.sessions) {
          lsYearMap.set(`${s.termNumber || term.termNumber}-${s.sessionNumber}`, s.year);
        }
      }
      const rsYearMap = new Map<number, number>();
      for (const s of discoveredMeta.rajyaSabha.sessions) {
        rsYearMap.set(s.sessionNumber, s.year);
      }
      for (const rec of collected) {
        if (rec.house === 'LS') {
          const y = lsYearMap.get(`${rec.termNumber || lsTerm}-${rec.sessionNumber}`);
          if (y) rec.sessionYear = y;
        } else {
          const y = rsYearMap.get(rec.sessionNumber);
          if (y) rec.sessionYear = y;
        }
      }
    } catch {
      // Keep original sessionLabel if session discovery is temporarily unreachable
    }

    const finalQueue = maxDocs > 0 ? collected.slice(0, maxDocs) : collected;
    const resolvedSummary = resolvedParts.join(' · ') || 'No matching sitting';

    sendEvent('index_ready', {
      records: finalQueue,
      warnings,
      resolvedSummary,
    });

    if (finalQueue.length === 0) {
      sendEvent('done', {
        totalIndexed: 0,
        downloadedCount: 0,
        analyzedCount: 0,
        failedCount: 0,
        dataRichCount: 0,
        mixedCount: 0,
        theoryHeavyCount: 0,
        warnings,
        resolvedSummary,
        message:
          warnings.length > 0
            ? warnings.join(' · ')
            : `No published questions found for ${sittingDate || resolvedSummary}.`,
      });
      res.end();
      return;
    }

    let downloadedCount = 0;
    let analyzedCount = 0;
    let failedCount = 0;
    let dataRichCount = 0;
    let mixedCount = 0;
    let theoryHeavyCount = 0;

    // Local DOCX/PDF extraction handles 6 concurrent docs cleanly with zero API quota limits!
    await runWithConcurrency(
      finalQueue,
      6,
      async (record) => {
        if (signal.aborted) return;

        const docLabel = `${record.house} Q.${record.questionNumber} (${record.questionType === 'STARRED' ? 'S' : 'U'})`;
        sendEvent('doc_status', {
          id: record.id,
          status: 'fetching',
          activeLabel: `Downloading ${docLabel}…`,
        });

        try {
          const { analysis, downloaded } = await downloadAndAnalyzeLocally(record, signal);
          if (signal.aborted) return;

          if (downloaded) downloadedCount += 1;
          analyzedCount += 1;
          if (analysis.contentCategory === 'data_rich') dataRichCount += 1;
          else if (analysis.contentCategory === 'mixed') mixedCount += 1;
          else theoryHeavyCount += 1;

          sendEvent('doc_analyzed', {
            id: record.id,
            downloaded,
            analysis,
            downloadedCount,
            analyzedCount,
            failedCount,
            dataRichCount,
            mixedCount,
            theoryHeavyCount,
          });
        } catch (err) {
          if (signal.aborted) return;
          const typedErr = err as Error & { downloaded?: boolean };
          if (typedErr.downloaded) downloadedCount += 1;
          failedCount += 1;
          const errorMessage = typedErr.message || 'Unable to download or parse document';
          const failureCategory = classifyFailureCategory(errorMessage);
          sendEvent('doc_failed', {
            id: record.id,
            downloaded: Boolean(typedErr.downloaded),
            errorMessage,
            failureCategory,
            downloadedCount,
            analyzedCount,
            failedCount,
            dataRichCount,
            mixedCount,
            theoryHeavyCount,
          });
        }
      },
      signal,
    );

    if (!signal.aborted) {
      sendEvent('done', {
        totalIndexed: finalQueue.length,
        downloadedCount,
        analyzedCount,
        failedCount,
        dataRichCount,
        mixedCount,
        theoryHeavyCount,
        warnings,
        resolvedSummary,
        message: `Completed: ${analyzedCount} analyzed (${dataRichCount} data-rich, ${mixedCount} mixed, ${theoryHeavyCount} theory-heavy) · ${failedCount} failed out of ${finalQueue.length} collected.`,
      });
    }
  } catch (err) {
    if (!signal.aborted) {
      const message = err instanceof Error ? err.message : 'Research stream failed unexpectedly';
      sendEvent('error', { message });
    }
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

// Retry local DOCX/PDF extraction for a single record
app.post('/api/research/analyze-one', async (req, res) => {
  try {
    const record = req.body?.record as QuestionRecord | undefined;
    if (!record || typeof record.id !== 'string' || typeof record.subject !== 'string') {
      res.status(400).json({ error: 'Valid question record is required.' });
      return;
    }

    const safePdfUrl = record.pdfUrl ? assertAllowedOfficialUrl(record.pdfUrl).toString() : null;
    const safeDocUrl = record.docUrl ? assertAllowedOfficialUrl(record.docUrl).toString() : null;

    const { analysis, downloaded } = await downloadAndAnalyzeLocally({
      ...record,
      pdfUrl: safePdfUrl,
      docUrl: safeDocUrl,
    });
    res.json({ analysis, downloaded });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to analyze document';
    res.status(502).json({
      error: message,
      failureCategory: classifyFailureCategory(message),
    });
  }
});

// On-demand Gemini AI newsroom brief & story angles enhancement (runs only when user clicks it)
app.post('/api/research/enhance-ai', async (req, res) => {
  try {
    const record = req.body?.record as QuestionRecord | undefined;
    if (!record || typeof record.id !== 'string' || typeof record.subject !== 'string') {
      res.status(400).json({ error: 'Valid question record is required.' });
      return;
    }

    let safePdfUrl: string | null = null;
    if (record.pdfUrl) {
      safePdfUrl = assertAllowedOfficialUrl(record.pdfUrl).toString();
    }
    const pdfBuffer = safePdfUrl ? await fetchOfficialPdfBuffer(safePdfUrl) : null;
    if (!pdfBuffer && !record.answerText) {
      res.status(422).json({ error: 'No official PDF available for AI brief generation.' });
      return;
    }

    const analysis = await analyzeParliamentDocument(
      { ...record, pdfUrl: safePdfUrl },
      pdfBuffer,
    );
    res.json({ analysis });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'AI enhancement failed';
    const status = message.includes('429') || message.toLowerCase().includes('rate limit') ? 429 : 502;
    res.status(status).json({ error: message });
  }
});

// Cross-session, cross-house Related Documents search (LS all recent terms + RS all sessions including question body)
app.post('/api/research/related', async (req, res) => {
  try {
    const rawSeed = req.body?.seed as Record<string, unknown> | undefined;
    if (
      !rawSeed ||
      typeof rawSeed.id !== 'string' ||
      typeof rawSeed.subject !== 'string' ||
      !rawSeed.subject.trim()
    ) {
      res.status(400).json({ error: 'A valid parliamentary question seed is required.' });
      return;
    }

    const houseRaw = String(rawSeed.house || 'LS').toUpperCase();
    const house: ParliamentHouse = houseRaw === 'RS' ? 'RS' : 'LS';

    const excludedIds = Array.isArray(req.body?.excludedIds)
      ? req.body.excludedIds
          .filter((v: unknown): v is string => typeof v === 'string' && v.length <= 160)
          .slice(0, 100)
      : [];

    const manualQuery =
      typeof req.body?.manualQuery === 'string'
        ? req.body.manualQuery.trim().slice(0, 120)
        : undefined;

    const result = await findRelatedParliamentDocuments({
      seed: {
        id: rawSeed.id.slice(0, 160),
        house,
        termNumber: typeof rawSeed.termNumber === 'number' ? rawSeed.termNumber : undefined,
        sessionNumber: typeof rawSeed.sessionNumber === 'number' ? rawSeed.sessionNumber : undefined,
        sittingDate: typeof rawSeed.sittingDate === 'string' ? rawSeed.sittingDate.slice(0, 32) : undefined,
        subject: rawSeed.subject.slice(0, 500),
        ministry: typeof rawSeed.ministry === 'string' ? rawSeed.ministry.slice(0, 200) : '',
        questionText: typeof rawSeed.questionText === 'string' ? rawSeed.questionText.slice(0, 4000) : null,
        answerText: typeof rawSeed.answerText === 'string' ? rawSeed.answerText.slice(0, 4000) : null,
        summary: typeof rawSeed.summary === 'string' ? rawSeed.summary.slice(0, 2000) : null,
        keyFiguresSummary:
          typeof rawSeed.keyFiguresSummary === 'string'
            ? rawSeed.keyFiguresSummary.slice(0, 2000)
            : null,
        tags: Array.isArray(rawSeed.tags)
          ? rawSeed.tags.filter((t: unknown): t is string => typeof t === 'string').slice(0, 10)
          : [],
      },
      excludedIds,
      manualQuery,
    });

    res.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unable to search related parliamentary documents.';
    res.status(502).json({ error: message });
  }
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Parliamentary Data Research Assistant running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
