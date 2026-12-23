/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { onAuthStateChanged, type User } from 'firebase/auth';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { ExportsView } from './components/ExportsView.tsx';
import { HowToUsePanel } from './components/HowToUsePanel.tsx';
import { InspectionDrawer } from './components/InspectionDrawer.tsx';
import { MastheadControls } from './components/MastheadControls.tsx';
import { ProgressStrip } from './components/ProgressStrip.tsx';
import { RankedLedger } from './components/RankedLedger.tsx';
import { SavedNotesView } from './components/SavedNotesView.tsx';
import { SessionsView } from './components/SessionsView.tsx';
import {
  SummaryBreakdownCard,
  type CategoryFilter,
} from './components/SummaryBreakdownCard.tsx';
import { TopNavBar, type WorkspaceView } from './components/TopNavBar.tsx';
import { auth, getFriendlyFirestoreMessage, signInWithGoogle, signOutUser } from './firebase.ts';
import {
  buildGoogleSheetsTsv,
  buildRankedReportCsv,
  buildRankedReportMarkdown,
  downloadRankedReportExcel,
  slugifyFilename,
  triggerFileDownload,
} from './lib/exports.ts';
import {
  recalculateRecordAnalysis,
  sortRecordsByDataRichness,
} from './lib/scoring.ts';
import {
  addExcludedKeyToGroup,
  buildQuestionKey,
  buildTopicGroupId,
  deleteResearchSnapshot,
  deleteSavedStory,
  fetchUserSavedStories,
  fetchUserSnapshots,
  fetchUserTopicGroups,
  saveRelatedDocToGroup,
  saveResearchSnapshot,
  updateSavedStoryFields,
  upsertSavedStory,
  upsertTopicGroup,
} from './lib/firestoreStore.ts';
import type {
  DataRichnessAnalysis,
  HouseSelection,
  QuestionRecord,
  RelatedDocumentResult,
  RelatedSearchResponse,
  ResearchProgress,
  ResearchSnapshot,
  SavedStoryRecord,
  SearchMode,
  SessionsDiscoveryResponse,
  StoryStatus,
  TopicGroupRecord,
} from './types/parliament.ts';

function dotDateToIso(dot: string): string {
  const parts = dot.split('.');
  if (parts.length === 3 && parts[2].length === 4) {
    return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
  }
  return '';
}

function formatIsoDateReadable(iso: string): string {
  if (!iso) return '';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}

const INITIAL_PROGRESS: ResearchProgress = {
  phase: 'idle',
  message: '',
  totalIndexed: 0,
  queuedCount: 0,
  downloadedCount: 0,
  analyzedCount: 0,
  failedCount: 0,
  dataRichCount: 0,
  mixedCount: 0,
  theoryHeavyCount: 0,
};

function ResearchDeskApp() {
  const [activeView, setActiveView] = useState<WorkspaceView>('desk');
  const [howToUseOpen, setHowToUseOpen] = useState(false);

  // Auth & Firebase state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);

  const [savedStories, setSavedStories] = useState<SavedStoryRecord[]>([]);
  const [topicGroups, setTopicGroups] = useState<TopicGroupRecord[]>([]);
  const [savedLoading, setSavedLoading] = useState(false);
  const [snapshots, setSnapshots] = useState<ResearchSnapshot[]>([]);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [snapshotBusy, setSnapshotBusy] = useState(false);

  // Cross-session Related Documents cache
  const [relatedCache, setRelatedCache] = useState<Record<string, RelatedSearchResponse>>({});
  const [relatedLoadingIds, setRelatedLoadingIds] = useState<Set<string>>(new Set());
  const [relatedErrors, setRelatedErrors] = useState<Record<string, string>>({});

  // Live session discovery
  const [sessions, setSessions] = useState<SessionsDiscoveryResponse | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);

  // Run controls — both Complete Session AND Date-Wise modes
  const [searchMode, setSearchMode] = useState<SearchMode>('session');
  const [houseSelection, setHouseSelection] = useState<HouseSelection>('BOTH');
  const [lsTerm, setLsTerm] = useState<number>(18);
  const [lsSession, setLsSession] = useState<number>(9);
  const [rsSession, setRsSession] = useState<number>(272);
  const [selectedDateIso, setSelectedDateIso] = useState<string>('2026-12-22');
  const [questionTypeFilter, setQuestionTypeFilter] = useState<string>('ALL');
  const [maxDocs, setMaxDocs] = useState<number>(0); // 0 = All documents

  // Track what the current displayed run represents (so summary stays accurate even if user changes inputs)
  const [activeRunTitle, setActiveRunTitle] = useState<string>('');
  const [activeRunSubtitle, setActiveRunSubtitle] = useState<string>('');

  // Active research state
  const [records, setRecords] = useState<QuestionRecord[]>([]);
  const [progress, setProgress] = useState<ResearchProgress>(INITIAL_PROGRESS);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  // Filters (sorting is locked to descending Data Richness Score everywhere)
  const [searchQuery, setSearchQuery] = useState('');
  const [ministryFilter, setMinistryFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [tablesOnly, setTablesOnly] = useState(false);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);

  // Local subtle toast notification (never shows raw Firebase JSON)
  const [toast, setToast] = useState<{ text: string; isError: boolean } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string, isError = false) => {
    setToast({ text: msg, isError });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), isError ? 4600 : 3200);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  const reloadUserData = useCallback(
    async (uid: string) => {
      setSavedLoading(true);
      setSnapshotsLoading(true);
      try {
        const [storiesData, groupsData, snapsData] = await Promise.all([
          fetchUserSavedStories(uid),
          fetchUserTopicGroups(uid),
          fetchUserSnapshots(uid),
        ]);
        setSavedStories(storiesData);
        setTopicGroups(groupsData);
        setSnapshots(snapsData);
      } catch (err) {
        showToast(
          getFriendlyFirestoreMessage(err, 'Unable to load your saved workspace.'),
          true,
        );
      } finally {
        setSavedLoading(false);
        setSnapshotsLoading(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setSavedStories([]);
      setTopicGroups([]);
      setSnapshots([]);
      setRelatedCache({});
      return;
    }
    void reloadUserData(user.uid);
  }, [authReady, user, reloadUserData]);

  const loadSessions = useCallback(async (forceRefresh = false) => {
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const res = await fetch(forceRefresh ? '/api/sessions?refresh=1' : '/api/sessions');
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as SessionsDiscoveryResponse;
      setSessions(data);
      if (data.lokSabha.latestSession) {
        setLsTerm(data.lokSabha.latestSession.termNumber || data.lokSabha.latestTerm);
        setLsSession(data.lokSabha.latestSession.sessionNumber);
        const latestDate = data.lokSabha.latestSession.sittingDates[0];
        if (latestDate) {
          const iso = dotDateToIso(latestDate);
          if (iso) setSelectedDateIso(iso);
        }
      }
      if (data.rajyaSabha.latestSession) {
        setRsSession(data.rajyaSabha.latestSession.sessionNumber);
      }
    } catch (err) {
      setSessionsError(
        err instanceof Error ? err.message : 'Unable to detect latest sessions from sansad.in.',
      );
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    return () => {
      eventSourceRef.current?.close();
    };
  }, []);

  const handleLsTermChange = (term: number) => {
    setLsTerm(term);
    const found = sessions?.lokSabha.terms.find((t) => t.termNumber === term);
    if (found?.sessions[0]) {
      setLsSession(found.sessions[0].sessionNumber);
    }
  };

  const handleSignIn = async () => {
    setAuthBusy(true);
    try {
      await signInWithGoogle();
      showToast('Signed in to your Parliamentary Desk workspace.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sign-in was cancelled.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOutUser();
      showToast('Signed out.');
    } finally {
      setAuthBusy(false);
    }
  };

  const stopResearch = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    setProgress((prev) => ({
      ...prev,
      phase: 'stopped',
      message: 'Stopped by user. Analyzed results remain below.',
      activeLabel: undefined,
    }));
  }, []);

  const houseLabelReadable = useMemo(() => {
    if (houseSelection === 'LS') return 'Lok Sabha';
    if (houseSelection === 'RS') return 'Rajya Sabha';
    return 'Both Houses';
  }, [houseSelection]);

  const currentSessionSummary = useMemo(() => {
    if (searchMode === 'date') {
      return `${formatIsoDateReadable(selectedDateIso)} · ${houseLabelReadable}`;
    }
    const parts: string[] = [];
    if (houseSelection === 'LS' || houseSelection === 'BOTH') {
      parts.push(`${lsTerm}th Lok Sabha S${lsSession}`);
    }
    if (houseSelection === 'RS' || houseSelection === 'BOTH') {
      parts.push(`Rajya Sabha S${rsSession}`);
    }
    return parts.join(' · ');
  }, [searchMode, selectedDateIso, houseLabelReadable, houseSelection, lsTerm, lsSession, rsSession]);

  const startResearch = useCallback(() => {
    if (searchMode === 'date' && !selectedDateIso) {
      showToast('Please select a date first.');
      return;
    }

    eventSourceRef.current?.close();
    setRecords([]);
    setSelectedId(null);
    setWarnings([]);
    setCategoryFilter('ALL');
    setActiveView('desk');

    const title =
      searchMode === 'date'
        ? `Selected Date: ${formatIsoDateReadable(selectedDateIso)}`
        : `Complete Session: ${currentSessionSummary}`;
    setActiveRunTitle(title);
    setActiveRunSubtitle(houseLabelReadable);

    const params = new URLSearchParams({
      mode: searchMode,
      house: houseSelection,
      lsTerm: String(lsTerm),
      lsSession: String(lsSession),
      rsSession: String(rsSession),
      questionType: questionTypeFilter,
      maxDocs: searchMode === 'date' ? '0' : String(maxDocs),
    });
    if (searchMode === 'date') {
      params.set('date', selectedDateIso);
    }

    setProgress({
      ...INITIAL_PROGRESS,
      phase: 'discovering',
      message:
        searchMode === 'date'
          ? `Finding Parliament session(s) for ${formatIsoDateReadable(selectedDateIso)}…`
          : 'Connecting to official sansad.in portals…',
    });

    const es = new EventSource(`/api/research/stream?${params.toString()}`);
    eventSourceRef.current = es;

    es.addEventListener('status', (e) => {
      const data = JSON.parse((e as MessageEvent).data);
      setProgress((prev) => ({
        ...prev,
        phase: data.phase || prev.phase,
        message: data.message || prev.message,
      }));
    });

    es.addEventListener('index_ready', (e) => {
      const data = JSON.parse((e as MessageEvent).data);
      const list = (data.records || []) as QuestionRecord[];
      const warn = (data.warnings || []) as string[];
      setRecords(list);
      setWarnings(warn);
      if (data.resolvedSummary) {
        setActiveRunSubtitle(`${houseLabelReadable} · ${data.resolvedSummary}`);
      }
      setProgress((prev) => ({
        ...prev,
        phase: list.length > 0 ? 'analyzing' : 'complete',
        message:
          list.length > 0
            ? `Collected ${list.length} official questions. Downloading DOCX/PDF documents…`
            : 'No matching published questions found.',
        totalIndexed: list.length,
        queuedCount: list.length,
        resolvedSummary: data.resolvedSummary,
      }));
    });

    es.addEventListener('doc_status', (e) => {
      const data = JSON.parse((e as MessageEvent).data) as {
        id: string;
        status: 'fetching' | 'analyzing';
        activeLabel?: string;
      };
      setRecords((prev) =>
        prev.map((r) => (r.id === data.id ? { ...r, status: data.status } : r)),
      );
      setProgress((prev) => ({
        ...prev,
        phase: 'analyzing',
        activeLabel: data.activeLabel || prev.activeLabel,
      }));
    });

    es.addEventListener('doc_analyzed', (e) => {
      const data = JSON.parse((e as MessageEvent).data) as {
        id: string;
        downloaded?: boolean;
        analysis: DataRichnessAnalysis;
        downloadedCount: number;
        analyzedCount: number;
        failedCount: number;
        dataRichCount: number;
        mixedCount: number;
        theoryHeavyCount: number;
      };
      setRecords((prev) =>
        prev.map((r) =>
          r.id === data.id
            ? {
                ...r,
                status: 'analyzed',
                downloaded: Boolean(data.downloaded),
                analysis: data.analysis,
                errorMessage: undefined,
                failureCategory: undefined,
              }
            : r,
        ),
      );
      setProgress((prev) => ({
        ...prev,
        downloadedCount: data.downloadedCount,
        analyzedCount: data.analyzedCount,
        failedCount: data.failedCount,
        dataRichCount: data.dataRichCount,
        mixedCount: data.mixedCount,
        theoryHeavyCount: data.theoryHeavyCount,
      }));
    });

    es.addEventListener('doc_failed', (e) => {
      const data = JSON.parse((e as MessageEvent).data) as {
        id: string;
        downloaded?: boolean;
        errorMessage: string;
        failureCategory?: string;
        downloadedCount: number;
        analyzedCount: number;
        failedCount: number;
        dataRichCount: number;
        mixedCount: number;
        theoryHeavyCount: number;
      };
      setRecords((prev) =>
        prev.map((r) =>
          r.id === data.id
            ? {
                ...r,
                status: 'failed',
                downloaded: Boolean(data.downloaded),
                errorMessage: data.errorMessage,
                failureCategory: data.failureCategory,
              }
            : r,
        ),
      );
      setProgress((prev) => ({
        ...prev,
        downloadedCount: data.downloadedCount,
        analyzedCount: data.analyzedCount,
        failedCount: data.failedCount,
        dataRichCount: data.dataRichCount,
        mixedCount: data.mixedCount,
        theoryHeavyCount: data.theoryHeavyCount,
      }));
    });

    es.addEventListener('done', (e) => {
      const data = JSON.parse((e as MessageEvent).data);
      if (Array.isArray(data.warnings)) setWarnings(data.warnings);
      setProgress((prev) => ({
        ...prev,
        phase: 'complete',
        message: data.message || 'Live research run complete.',
        downloadedCount: data.downloadedCount ?? prev.downloadedCount,
        analyzedCount: data.analyzedCount ?? prev.analyzedCount,
        failedCount: data.failedCount ?? prev.failedCount,
        dataRichCount: data.dataRichCount ?? prev.dataRichCount,
        mixedCount: data.mixedCount ?? prev.mixedCount,
        theoryHeavyCount: data.theoryHeavyCount ?? prev.theoryHeavyCount,
        activeLabel: undefined,
      }));
      es.close();
      eventSourceRef.current = null;
    });

    es.addEventListener('error', (e) => {
      const evt = e as MessageEvent;
      let errMsg = 'Connection to research stream was interrupted.';
      if (evt.data) {
        try {
          const parsed = JSON.parse(evt.data);
          if (parsed.message) errMsg = parsed.message;
        } catch {
          // ignore
        }
      }
      setProgress((prev) => ({
        ...prev,
        phase: 'error',
        error: errMsg,
        activeLabel: undefined,
      }));
      es.close();
      eventSourceRef.current = null;
    });
  }, [
    searchMode,
    selectedDateIso,
    houseSelection,
    houseLabelReadable,
    currentSessionSummary,
    lsTerm,
    lsSession,
    rsSession,
    questionTypeFilter,
    maxDocs,
    showToast,
  ]);

  const recomputeProgressFromRecords = (next: QuestionRecord[]) => {
    const analyzed = next.filter((x) => x.status === 'analyzed' && x.analysis);
    setProgress((p) => ({
      ...p,
      downloadedCount: next.filter((x) => x.downloaded || Boolean(x.analysis?.pdfBytes)).length,
      analyzedCount: analyzed.length,
      failedCount: next.filter((x) => x.status === 'failed').length,
      dataRichCount: analyzed.filter((x) => x.analysis?.contentCategory === 'data_rich').length,
      mixedCount: analyzed.filter((x) => x.analysis?.contentCategory === 'mixed').length,
      theoryHeavyCount: analyzed.filter((x) => x.analysis?.contentCategory === 'theory_heavy').length,
    }));
  };

  const analyzeSingleRecord = useCallback(
    async (record: QuestionRecord) => {
      setRecords((prev) =>
        prev.map((r) =>
          r.id === record.id
            ? { ...r, status: 'analyzing', errorMessage: undefined, failureCategory: undefined }
            : r,
        ),
      );
      try {
        const res = await fetch('/api/research/analyze-one', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ record }),
        });
        const body = await res.json();
        if (!res.ok) {
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        setRecords((prev) => {
          const next = prev.map((r) =>
            r.id === record.id
              ? {
                  ...r,
                  status: 'analyzed' as const,
                  downloaded: Boolean(body.downloaded),
                  analysis: body.analysis as DataRichnessAnalysis,
                  errorMessage: undefined,
                  failureCategory: undefined,
                }
              : r,
          );
          recomputeProgressFromRecords(next);
          return next;
        });
        showToast(`Analysed ${record.house} Q.${record.questionNumber}.`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Retry failed';
        setRecords((prev) => {
          const next = prev.map((r) =>
            r.id === record.id ? { ...r, status: 'failed' as const, errorMessage: msg } : r,
          );
          recomputeProgressFromRecords(next);
          return next;
        });
        showToast(`Retry failed: ${msg}`);
      }
    },
    [showToast],
  );

  const handleEnhanceAi = useCallback(
    async (record: QuestionRecord) => {
      const res = await fetch('/api/research/enhance-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ record }),
      });
      const body = await res.json();
      if (!res.ok) {
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      setRecords((prev) => {
        const next = prev.map((r) =>
          r.id === record.id
            ? {
                ...r,
                status: 'analyzed' as const,
                analysis: body.analysis as DataRichnessAnalysis,
              }
            : r,
        );
        recomputeProgressFromRecords(next);
        return next;
      });
      showToast(`Enhanced ${record.house} Q.${record.questionNumber} with Gemini AI brief.`);
    },
    [showToast],
  );

  const handleRetryFailed = useCallback(async () => {
    const failed = records.filter((r) => r.status === 'failed');
    if (failed.length === 0) return;
    showToast(`Retrying ${failed.length} failed document${failed.length === 1 ? '' : 's'}…`);
    for (const r of failed) {
      await analyzeSingleRecord(r);
    }
  }, [records, analyzeSingleRecord, showToast]);

  const savedByQuestionKey = useMemo(() => {
    const map = new Map<string, SavedStoryRecord>();
    for (const s of savedStories) {
      map.set(s.questionKey, s);
    }
    return map;
  }, [savedStories]);

  const bookmarkedRecordIds = useMemo(() => {
    const set = new Set<string>();
    for (const r of records) {
      if (savedByQuestionKey.get(buildQuestionKey(r.id))?.bookmarked) {
        set.add(r.id);
      }
    }
    return set;
  }, [records, savedByQuestionKey]);

  const handleFindRelatedForStory = useCallback(
    async (
      story: SavedStoryRecord,
      options?: { force?: boolean; manualQuery?: string; recordContext?: QuestionRecord },
    ): Promise<RelatedSearchResponse | null> => {
      const manualQuery = options?.manualQuery?.trim();
      if (!manualQuery && !options?.force && relatedCache[story.id]) {
        return relatedCache[story.id];
      }

      if (!manualQuery) {
        setRelatedLoadingIds((prev) => {
          const next = new Set(prev);
          next.add(story.id);
          return next;
        });
        setRelatedErrors((prev) => {
          const next = { ...prev };
          delete next[story.id];
          return next;
        });
      }

      try {
        const groupRecord = story.topicGroupId
          ? topicGroups.find((g) => g.id === story.topicGroupId)
          : undefined;
        const excludedIds = groupRecord?.excludedQuestionKeys || [];
        const ctx = options?.recordContext;

        const res = await fetch('/api/research/related', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            seed: {
              id: story.questionKey,
              house: story.house,
              termNumber: story.termNumber ?? ctx?.termNumber,
              sessionNumber: story.sessionNumber ?? ctx?.sessionNumber,
              sittingDate: story.sittingDate,
              subject: story.subject,
              ministry: story.ministry,
              questionText: ctx?.questionText ?? null,
              answerText: ctx?.answerText ?? null,
              summary: story.newsroomSummary || ctx?.analysis?.newsroomSummary || null,
              keyFiguresSummary: story.keyFiguresSummary || null,
              tags: story.tags || [],
            },
            excludedIds,
            manualQuery,
          }),
        });
        const body = await res.json();
        if (!res.ok) {
          throw new Error(body.error || 'Unable to find related questions right now.');
        }
        const data = body as RelatedSearchResponse;

        if (!manualQuery) {
          setRelatedCache((prev) => ({ ...prev, [story.id]: data }));
          // Persist topic group title & keywords in Firebase when newly discovered
          if (user && story.topicGroupId && !groupRecord && data.topicTitle) {
            try {
              const savedGroup = await upsertTopicGroup({
                groupId: story.topicGroupId,
                title: data.topicTitle,
                keywords: data.seedTerms,
                primaryStoryId: story.id,
                primaryQuestionKey: story.questionKey,
                excludedQuestionKeys: [],
              });
              setTopicGroups((prev) => [savedGroup, ...prev.filter((g) => g.id !== savedGroup.id)]);
              if (story.topicGroupTitle !== data.topicTitle) {
                await updateSavedStoryFields(story.id, { topicGroupTitle: data.topicTitle });
                setSavedStories((prev) =>
                  prev.map((s) =>
                    s.id === story.id ? { ...s, topicGroupTitle: data.topicTitle } : s,
                  ),
                );
              }
            } catch {
              // Non-fatal background metadata sync
            }
          }
        }
        return data;
      } catch (err) {
        if (!manualQuery) {
          setRelatedErrors((prev) => ({
            ...prev,
            [story.id]:
              err instanceof Error ? err.message : 'Unable to search related documents right now.',
          }));
        }
        return null;
      } finally {
        if (!manualQuery) {
          setRelatedLoadingIds((prev) => {
            const next = new Set(prev);
            next.delete(story.id);
            return next;
          });
        }
      }
    },
    [relatedCache, topicGroups, user],
  );

  const handleToggleBookmark = async (record: QuestionRecord) => {
    if (!user) {
      showToast('Please sign in with Google to save stories.');
      void handleSignIn();
      return;
    }
    const existing = savedByQuestionKey.get(buildQuestionKey(record.id));
    const nextBookmarked = !(existing?.bookmarked ?? false);
    try {
      const saved = await upsertSavedStory({
        record,
        bookmarked: nextBookmarked,
        storyStatus: existing?.storyStatus || 'to_pitch',
        tags: existing?.tags || [],
        personalNotes: existing?.personalNotes || '',
        storyAngles: existing?.storyAngles ?? record.analysis?.storyAngles,
        topicGroupId: existing?.topicGroupId,
        topicGroupTitle: existing?.topicGroupTitle,
        matchKind: existing?.matchKind || 'primary',
      });
      setSavedStories((prev) => {
        const filtered = prev.filter((s) => s.id !== saved.id);
        return [saved, ...filtered];
      });
      showToast(nextBookmarked ? 'Story saved successfully!' : 'Bookmark removed.');
      // Automatically identify related LS/RS documents in the background when saving a story
      if (nextBookmarked) {
        void handleFindRelatedForStory(saved, { recordContext: record });
      }
    } catch (err) {
      showToast(
        getFriendlyFirestoreMessage(err, 'Unable to save story. Please try again.'),
        true,
      );
    }
  };

  const handleSaveNotesFromDrawer = async (payload: {
    record: QuestionRecord;
    bookmarked: boolean;
    storyStatus: StoryStatus;
    tags: string[];
    personalNotes: string;
    storyAngles: string[];
  }) => {
    if (!user) {
      throw new Error('Please sign in with Google to save notes.');
    }
    const existing = savedByQuestionKey.get(buildQuestionKey(payload.record.id));
    const saved = await upsertSavedStory({
      ...payload,
      topicGroupId: existing?.topicGroupId,
      topicGroupTitle: existing?.topicGroupTitle,
      matchKind: existing?.matchKind || 'primary',
    });
    setSavedStories((prev) => {
      const filtered = prev.filter((s) => s.id !== saved.id);
      return [saved, ...filtered];
    });
    if (payload.bookmarked && !existing?.bookmarked) {
      void handleFindRelatedForStory(saved, { recordContext: payload.record });
    }
  };

  const handleBookmarkRelated = async (
    parentStory: SavedStoryRecord,
    related: RelatedDocumentResult,
    suggestedGroupTitle?: string,
  ) => {
    if (!user) {
      showToast('Please sign in with Google to save stories.');
      return;
    }
    try {
      const groupId =
        parentStory.topicGroupId || buildTopicGroupId(user.uid, parentStory.questionKey);
      const groupTitle =
        suggestedGroupTitle ||
        parentStory.topicGroupTitle ||
        relatedCache[parentStory.id]?.topicTitle ||
        `${parentStory.subject.slice(0, 65)} – Related Questions`;

      // Ensure TopicGroup exists in Firestore
      const existingGroup = topicGroups.find((g) => g.id === groupId);
      if (!existingGroup) {
        const createdGroup = await upsertTopicGroup({
          groupId,
          title: groupTitle,
          keywords: relatedCache[parentStory.id]?.seedTerms || [],
          primaryStoryId: parentStory.id,
          primaryQuestionKey: parentStory.questionKey,
          excludedQuestionKeys: [],
        });
        setTopicGroups((prev) => [createdGroup, ...prev.filter((g) => g.id !== createdGroup.id)]);
      }

      // Ensure parent story is linked to the same group
      if (!parentStory.topicGroupId) {
        await updateSavedStoryFields(parentStory.id, {
          topicGroupId: groupId,
          topicGroupTitle: groupTitle,
          matchKind: 'primary',
        });
        setSavedStories((prev) =>
          prev.map((s) =>
            s.id === parentStory.id
              ? { ...s, topicGroupId: groupId, topicGroupTitle: groupTitle, matchKind: 'primary' }
              : s,
          ),
        );
      }

      // Save the related PDF into the SAME topic group
      const savedRel = await saveRelatedDocToGroup({
        related,
        groupId,
        groupTitle,
        storyStatus: parentStory.storyStatus,
      });

      setSavedStories((prev) => {
        const filtered = prev.filter((s) => s.id !== savedRel.id);
        return [savedRel, ...filtered];
      });
      showToast('Story saved to topic group!');
    } catch (err) {
      showToast(
        getFriendlyFirestoreMessage(err, 'Unable to add document to topic group.'),
        true,
      );
    }
  };

  const handleRemoveFromGroup = async (story: SavedStoryRecord, groupId: string) => {
    try {
      await updateSavedStoryFields(story.id, {
        topicGroupId: '',
        topicGroupTitle: '',
        matchKind: '',
        matchReason: '',
      });
      setSavedStories((prev) =>
        prev.map((s) =>
          s.id === story.id
            ? { ...s, topicGroupId: '', topicGroupTitle: '', matchKind: '', matchReason: '' }
            : s,
        ),
      );

      const group = topicGroups.find((g) => g.id === groupId);
      if (group) {
        const nextExcluded = await addExcludedKeyToGroup(
          groupId,
          story.questionKey,
          group.excludedQuestionKeys || [],
        );
        setTopicGroups((prev) =>
          prev.map((g) =>
            g.id === groupId ? { ...g, excludedQuestionKeys: nextExcluded } : g,
          ),
        );
      }
      showToast('Removed from topic group.');
    } catch (err) {
      showToast(
        getFriendlyFirestoreMessage(err, 'Unable to update topic group.'),
        true,
      );
    }
  };

  const handleUpdateSavedStatus = async (storyId: string, status: StoryStatus) => {
    try {
      await updateSavedStoryFields(storyId, { storyStatus: status });
      setSavedStories((prev) =>
        prev.map((s) => (s.id === storyId ? { ...s, storyStatus: status } : s)),
      );
      showToast('Story status updated.');
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, 'Unable to update story status.'), true);
    }
  };

  const handleUpdateSavedNote = async (storyId: string, personalNotes: string) => {
    try {
      await updateSavedStoryFields(storyId, { personalNotes });
      setSavedStories((prev) =>
        prev.map((s) => (s.id === storyId ? { ...s, personalNotes } : s)),
      );
      showToast('Notes saved successfully!');
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, 'Unable to save notes.'), true);
    }
  };

  const handleUpdateSavedAngles = async (storyId: string, storyAngles: string[]) => {
    try {
      await updateSavedStoryFields(storyId, { storyAngles });
      setSavedStories((prev) =>
        prev.map((s) => (s.id === storyId ? { ...s, storyAngles } : s)),
      );
      showToast('Story angles saved successfully!');
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, 'Unable to save story angles.'), true);
    }
  };

  const handleDeleteSavedStory = async (storyId: string) => {
    try {
      await deleteSavedStory(storyId);
      setSavedStories((prev) => prev.filter((s) => s.id !== storyId));
      showToast('Story removed.');
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, 'Unable to delete saved story.'), true);
    }
  };

  const handleSaveSnapshot = async () => {
    if (!user) {
      showToast('Sign in with Google to save research snapshots.');
      void handleSignIn();
      return;
    }
    setSnapshotBusy(true);
    try {
      const label = `${activeRunTitle || currentSessionSummary} (${new Date().toLocaleDateString('en-IN')})`;
      const snap = await saveResearchSnapshot({
        label,
        houseSelection,
        sessionSummary: activeRunSubtitle || currentSessionSummary,
        records: sortedAllRecords,
      });
      setSnapshots((prev) => [snap, ...prev]);
      showToast('Session snapshot saved.');
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, 'Unable to save snapshot.'), true);
    } finally {
      setSnapshotBusy(false);
    }
  };

  const handleDeleteSnapshot = async (snapshotId: string) => {
    try {
      await deleteResearchSnapshot(snapshotId);
      setSnapshots((prev) => prev.filter((s) => s.id !== snapshotId));
      showToast('Snapshot deleted.');
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, 'Unable to delete snapshot.'), true);
    }
  };

  const availableMinistries = useMemo(() => {
    return Array.from(new Set(records.map((r) => r.ministry).filter(Boolean))).sort();
  }, [records]);

  // Authoritative descending Data Richness Score ranking across ALL collected documents
  // (Data-rich, Mixed, and Theory-heavy compared together; never sorted by Question Number)
  const sortedAllRecords = useMemo(() => {
    const lsYearMap = new Map<string, number>();
    const rsYearMap = new Map<number, number>();
    if (sessions) {
      for (const term of sessions.lokSabha.terms) {
        for (const s of term.sessions) {
          lsYearMap.set(`${s.termNumber || term.termNumber}-${s.sessionNumber}`, s.year);
        }
      }
      for (const s of sessions.rajyaSabha.sessions) {
        rsYearMap.set(s.sessionNumber, s.year);
      }
    }
    return records
      .map((rec) => {
        const recalculated = recalculateRecordAnalysis(rec);
        if (recalculated.sessionYear) return recalculated;
        const year =
          recalculated.house === 'LS'
            ? lsYearMap.get(`${recalculated.termNumber || lsTerm}-${recalculated.sessionNumber}`)
            : rsYearMap.get(recalculated.sessionNumber);
        return year ? { ...recalculated, sessionYear: year } : recalculated;
      })
      .sort(sortRecordsByDataRichness);
  }, [records, sessions, lsTerm]);

  const filteredAndSortedRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedAllRecords.filter((r) => {
      if (ministryFilter && r.ministry !== ministryFilter) return false;
      if (categoryFilter === 'FAILED' && r.status !== 'failed') return false;
      if (
        categoryFilter !== 'ALL' &&
        categoryFilter !== 'FAILED' &&
        r.analysis?.contentCategory !== categoryFilter
      ) {
        return false;
      }
      if (tablesOnly && (r.analysis?.tableCount || 0) === 0) return false;
      if (bookmarkedOnly && !bookmarkedRecordIds.has(r.id)) return false;
      if (!q) return true;
      const hay = [
        r.subject,
        r.ministry,
        r.questionNumber,
        r.askedBy.join(' '),
        r.analysis?.suggestedHeadline || '',
        r.analysis?.newsroomSummary || '',
        r.analysis?.researchNotes || '',
        r.analysis?.dataPeriod || '',
        r.errorMessage || '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [
    sortedAllRecords,
    searchQuery,
    ministryFilter,
    categoryFilter,
    tablesOnly,
    bookmarkedOnly,
    bookmarkedRecordIds,
  ]);

  const selectedRecord = useMemo(
    () => sortedAllRecords.find((r) => r.id === selectedId) || null,
    [sortedAllRecords, selectedId],
  );

  const isRunning =
    progress.phase === 'discovering' ||
    progress.phase === 'indexing' ||
    progress.phase === 'analyzing';

  const reportTitle = activeRunTitle || `Parliamentary Data Report — ${currentSessionSummary}`;

  // Export ALL records strictly ranked descending by Data Richness Score
  const handleExportFullExcel = () => {
    downloadRankedReportExcel(sortedAllRecords, reportTitle);
    showToast(`Downloaded Excel workbook (${sortedAllRecords.length} ranked rows).`);
  };

  const handleExportFullSheetsCsv = () => {
    const csv = buildRankedReportCsv(sortedAllRecords);
    triggerFileDownload(csv, `${slugifyFilename(reportTitle)}-sheets.csv`, 'text/csv');
    showToast(`Downloaded ${sortedAllRecords.length} ranked rows for Google Sheets.`);
  };

  const handleCopyFullSheetsTsv = async (): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(buildGoogleSheetsTsv(sortedAllRecords));
      showToast('Copied ranked table — paste straight into Google Sheets.');
      return true;
    } catch {
      showToast('Unable to copy to clipboard.');
      return false;
    }
  };

  const handleExportFilteredExcel = () => {
    downloadRankedReportExcel(filteredAndSortedRecords, reportTitle);
    showToast(`Downloaded Excel workbook (${filteredAndSortedRecords.length} ranked rows).`);
  };

  const handleExportFilteredCsv = () => {
    const csv = buildRankedReportCsv(filteredAndSortedRecords);
    triggerFileDownload(csv, `${slugifyFilename(reportTitle)}-sheets.csv`, 'text/csv');
    showToast(`Exported ${filteredAndSortedRecords.length} ranked rows to Sheet CSV.`);
  };

  const handleExportMarkdown = () => {
    const md = buildRankedReportMarkdown(filteredAndSortedRecords, reportTitle);
    triggerFileDownload(md, `${slugifyFilename(reportTitle)}-digest.md`, 'text/markdown');
    showToast(`Exported ranked Markdown digest (${filteredAndSortedRecords.length} records).`);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF9F5] text-[#1C1917]">
      <TopNavBar
        activeView={activeView}
        onSelectView={setActiveView}
        howToUseOpen={howToUseOpen}
        onOpenHowToUse={() => setHowToUseOpen((prev) => !prev)}
        user={user}
        authBusy={authBusy}
        onSignIn={() => void handleSignIn()}
        onSignOut={() => void handleSignOut()}
      />

      <div
        role="region"
        aria-label="Welcome message"
        className="border-b border-[#E2DBD0] bg-[#F4F0E8]"
      >
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-2.5 flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="w-1.5 h-1.5 rounded-full bg-[#8B2E1E] shrink-0"
          />
          <p className="font-serif text-sm sm:text-[15px] font-medium text-[#1C1917] leading-snug">
            Hi Palls, what are MPs asking? Let&apos;s dig in!
          </p>
        </div>
      </div>

      <main className="flex-1">
        {activeView === 'desk' && (
          <>
            <MastheadControls
              sessions={sessions}
              sessionsLoading={sessionsLoading}
              sessionsError={sessionsError}
              onRefreshSessions={() => void loadSessions(true)}
              searchMode={searchMode}
              onSearchModeChange={setSearchMode}
              houseSelection={houseSelection}
              onHouseChange={setHouseSelection}
              lsTerm={lsTerm}
              onLsTermChange={handleLsTermChange}
              lsSession={lsSession}
              onLsSessionChange={setLsSession}
              rsSession={rsSession}
              onRsSessionChange={setRsSession}
              selectedDateIso={selectedDateIso}
              onSelectedDateIsoChange={setSelectedDateIso}
              questionTypeFilter={questionTypeFilter}
              onQuestionTypeFilterChange={setQuestionTypeFilter}
              maxDocs={maxDocs}
              onMaxDocsChange={setMaxDocs}
              isRunning={isRunning}
              onStartResearch={startResearch}
              onStopResearch={stopResearch}
            />

            <ProgressStrip
              progress={progress}
              warnings={warnings}
              onRetryFailed={() => void handleRetryFailed()}
              onSaveSnapshot={() => void handleSaveSnapshot()}
              snapshotBusy={snapshotBusy}
              canSaveSnapshot={records.some((r) => r.status === 'analyzed')}
            />

            <SummaryBreakdownCard
              title={activeRunTitle || reportTitle}
              subtitle={activeRunSubtitle}
              records={sortedAllRecords}
              activeCategoryFilter={categoryFilter}
              onSelectCategoryFilter={setCategoryFilter}
              onExportExcel={handleExportFullExcel}
              onExportSheetsCsv={handleExportFullSheetsCsv}
              onCopySheetsTsv={handleCopyFullSheetsTsv}
              onRetryFailed={() => void handleRetryFailed()}
              isRunning={isRunning}
            />

            <RankedLedger
              records={filteredAndSortedRecords}
              allRecordsCount={sortedAllRecords.length}
              selectedId={selectedId}
              onSelectRecord={(r) => setSelectedId(r.id)}
              bookmarkedIds={bookmarkedRecordIds}
              onToggleBookmark={(r) => void handleToggleBookmark(r)}
              onRetryOne={(r) => void analyzeSingleRecord(r)}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              ministryFilter={ministryFilter}
              onMinistryChange={setMinistryFilter}
              availableMinistries={availableMinistries}
              categoryFilter={categoryFilter}
              onCategoryFilterChange={setCategoryFilter}
              tablesOnly={tablesOnly}
              onTablesOnlyChange={setTablesOnly}
              bookmarkedOnly={bookmarkedOnly}
              onBookmarkedOnlyChange={setBookmarkedOnly}
              onExportExcel={handleExportFilteredExcel}
              onExportCsv={handleExportFilteredCsv}
              onExportMarkdown={handleExportMarkdown}
              onStartQuickRun={startResearch}
              isRunning={isRunning}
            />
          </>
        )}

        {activeView === 'saved' && (
          <SavedNotesView
            isSignedIn={Boolean(user)}
            onSignIn={() => void handleSignIn()}
            stories={savedStories}
            topicGroups={topicGroups}
            loading={savedLoading}
            relatedCache={relatedCache}
            relatedLoadingIds={relatedLoadingIds}
            relatedErrors={relatedErrors}
            onFindRelated={handleFindRelatedForStory}
            onBookmarkRelated={handleBookmarkRelated}
            onRemoveFromGroup={handleRemoveFromGroup}
            onUpdateStatus={handleUpdateSavedStatus}
            onUpdateNote={handleUpdateSavedNote}
            onUpdateAngles={handleUpdateSavedAngles}
            onDeleteStory={handleDeleteSavedStory}
          />
        )}

        {activeView === 'sessions' && (
          <SessionsView
            isSignedIn={Boolean(user)}
            onSignIn={() => void handleSignIn()}
            snapshots={snapshots}
            loading={snapshotsLoading}
            onDeleteSnapshot={handleDeleteSnapshot}
          />
        )}

        {activeView === 'exports' && (
          <ExportsView records={filteredAndSortedRecords} reportTitle={reportTitle} />
        )}
      </main>

      <footer className="border-t border-[#E2DBD0] bg-[#F4F0E8] py-5 mt-12">
        <div className="max-w-[1380px] mx-auto px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#78716C]">
          <span>Parliamentary Data Research Assistant</span>
          <span>
            Live source data from{' '}
            <a
              href="https://sansad.in/ls/questions/questions-and-answers"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-[#1C1917]"
            >
              Lok Sabha
            </a>{' '}
            and{' '}
            <a
              href="https://sansad.in/rs/questions/questions-and-answers"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-[#1C1917]"
            >
              Rajya Sabha
            </a>{' '}
            (Digital Sansad)
          </span>
        </div>
      </footer>

      {selectedRecord && (
        <InspectionDrawer
          record={selectedRecord}
          savedStory={savedByQuestionKey.get(buildQuestionKey(selectedRecord.id))}
          isSignedIn={Boolean(user)}
          onSignIn={() => void handleSignIn()}
          onClose={() => setSelectedId(null)}
          onRetryAnalyze={(r) => void analyzeSingleRecord(r)}
          onEnhanceAi={handleEnhanceAi}
          onSaveNotes={handleSaveNotesFromDrawer}
        />
      )}

      <HowToUsePanel
        open={howToUseOpen}
        onClose={() => setHowToUseOpen(false)}
      />

      {toast && (
        <div
          role={toast.isError ? 'alert' : 'status'}
          className={`fixed bottom-6 right-6 z-50 px-4 py-2.5 text-xs font-medium shadow-md max-w-sm ${
            toast.isError
              ? 'bg-[#8B2E1E] text-[#FBF9F5]'
              : 'bg-[#1C1917] text-[#FBF9F5]'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ResearchDeskApp />
    </ErrorBoundary>
  );
}
