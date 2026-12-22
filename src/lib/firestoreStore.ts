import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase.ts';
import type {
  HouseSelection,
  QuestionRecord,
  ResearchSnapshot,
  ResearchSnapshotSummaryItem,
  SavedStoryRecord,
  StoryStatus,
} from '../types/parliament.ts';

const SAVED_STORIES_COLLECTION = 'savedStories';
const SNAPSHOTS_COLLECTION = 'researchSnapshots';

function sanitizeIdPart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'item';
}

function clampString(raw: string | null | undefined, max: number): string {
  return String(raw ?? '').trim().slice(0, max);
}

function clampStringArray(raw: string[] | undefined, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => clampString(item, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function buildStoryDocId(userId: string, questionKey: string): string {
  return `${sanitizeIdPart(userId)}__${sanitizeIdPart(questionKey)}`.slice(0, 128);
}

export function buildQuestionKey(questionId: string): string {
  return sanitizeIdPart(questionId).slice(0, 128);
}

export async function fetchUserSavedStories(userId: string): Promise<SavedStoryRecord[]> {
  try {
    const q = query(
      collection(db, SAVED_STORIES_COLLECTION),
      where('userId', '==', userId),
      orderBy('updatedAt', 'desc'),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SavedStoryRecord, 'id'>) }));
  } catch (error) {
    // Fallback without orderBy if composite index is still building
    try {
      const qFallback = query(
        collection(db, SAVED_STORIES_COLLECTION),
        where('userId', '==', userId),
        limit(100),
      );
      const snap = await getDocs(qFallback);
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<SavedStoryRecord, 'id'>),
      }));
      return items.sort((a, b) => (b.compositeScore || 0) - (a.compositeScore || 0));
    } catch (fallbackErr) {
      handleFirestoreError(fallbackErr, OperationType.LIST, SAVED_STORIES_COLLECTION);
    }
    handleFirestoreError(error, OperationType.LIST, SAVED_STORIES_COLLECTION);
  }
}

export async function upsertSavedStory(params: {
  record: QuestionRecord;
  bookmarked: boolean;
  storyStatus: StoryStatus;
  tags: string[];
  personalNotes: string;
}): Promise<SavedStoryRecord> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Please sign in with Google to save bookmarks and notes.');
  }

  const questionKey = buildQuestionKey(params.record.id);
  const docId = buildStoryDocId(uid, questionKey);
  const ref = doc(db, SAVED_STORIES_COLLECTION, docId);
  const path = `${SAVED_STORIES_COLLECTION}/${docId}`;

  const keyFiguresSummary = params.record.analysis?.keyFigures
    ? params.record.analysis.keyFigures
        .slice(0, 6)
        .map((k) => `${k.label}: ${k.value}${k.unit ? ` ${k.unit}` : ''}`)
        .join(' · ')
    : '';

  const tags = clampStringArray(params.tags, 8, 40);
  const storyAngles = clampStringArray(params.record.analysis?.storyAngles, 5, 300);
  const tableTitles = clampStringArray(
    params.record.analysis?.extractedTables?.map((t) => t.title),
    8,
    180,
  );

  const safePayload = {
    bookmarked: Boolean(params.bookmarked),
    storyStatus: params.storyStatus,
    tags,
    personalNotes: clampString(params.personalNotes, 8000),
    compositeScore: Number(params.record.analysis?.compositeScore || 0),
    tableCount: Math.max(0, Math.round(params.record.analysis?.tableCount || 0)),
    numericTokenCount: Math.max(0, Math.round(params.record.analysis?.numericTokenCount || 0)),
    suggestedHeadline: clampString(
      params.record.analysis?.suggestedHeadline || params.record.subject,
      300,
    ),
    newsroomSummary: clampString(params.record.analysis?.newsroomSummary || '', 2000),
    storyAngles,
    keyFiguresSummary: clampString(keyFiguresSummary, 2000),
    tableTitles,
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, safePayload);
      return {
        id: docId,
        ...(existing.data() as Omit<SavedStoryRecord, 'id'>),
        ...safePayload,
        updatedAt: new Date().toISOString(),
      };
    }

    const createPayload = {
      userId: uid,
      questionKey,
      house: params.record.house,
      sessionLabel: clampString(params.record.sessionLabel, 120) || 'Session',
      questionNumber: clampString(params.record.questionNumber, 32) || '0',
      questionType: params.record.questionType,
      subject: clampString(params.record.subject, 400) || 'Untitled Question',
      ministry: clampString(params.record.ministry, 200) || 'Unspecified Ministry',
      sittingDate: clampString(params.record.sittingDate, 32),
      pdfUrl: clampString(params.record.pdfUrl || '', 600),
      portalUrl: clampString(params.record.portalUrl, 300) || 'https://sansad.in',
      ...safePayload,
      createdAt: serverTimestamp(),
    };

    await setDoc(ref, createPayload);
    return {
      id: docId,
      ...createPayload,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateSavedStoryFields(
  storyId: string,
  updates: {
    bookmarked?: boolean;
    storyStatus?: StoryStatus;
    tags?: string[];
    personalNotes?: string;
  },
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  const path = `${SAVED_STORIES_COLLECTION}/${storyId}`;
  const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof updates.bookmarked === 'boolean') patch.bookmarked = updates.bookmarked;
  if (updates.storyStatus) patch.storyStatus = updates.storyStatus;
  if (updates.tags) patch.tags = clampStringArray(updates.tags, 8, 40);
  if (typeof updates.personalNotes === 'string') {
    patch.personalNotes = clampString(updates.personalNotes, 8000);
  }
  try {
    await updateDoc(doc(db, SAVED_STORIES_COLLECTION, storyId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSavedStory(storyId: string): Promise<void> {
  const path = `${SAVED_STORIES_COLLECTION}/${storyId}`;
  try {
    await deleteDoc(doc(db, SAVED_STORIES_COLLECTION, storyId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchUserSnapshots(userId: string): Promise<ResearchSnapshot[]> {
  try {
    const q = query(
      collection(db, SNAPSHOTS_COLLECTION),
      where('userId', '==', userId),
      orderBy('createdAt', 'desc'),
      limit(30),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ResearchSnapshot, 'id'>) }));
  } catch {
    try {
      const qFallback = query(
        collection(db, SNAPSHOTS_COLLECTION),
        where('userId', '==', userId),
        limit(30),
      );
      const snap = await getDocs(qFallback);
      return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ResearchSnapshot, 'id'>) }));
    } catch (fallbackErr) {
      handleFirestoreError(fallbackErr, OperationType.LIST, SNAPSHOTS_COLLECTION);
    }
  }
}

export async function saveResearchSnapshot(params: {
  label: string;
  houseSelection: HouseSelection;
  sessionSummary: string;
  records: QuestionRecord[];
}): Promise<ResearchSnapshot> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Please sign in with Google to save research snapshots.');
  }

  const snapshotId = sanitizeIdPart(`snap_${Date.now()}_${uid.slice(0, 8)}`).slice(0, 128);
  const path = `${SNAPSHOTS_COLLECTION}/${snapshotId}`;

  const analyzed = params.records.filter((r) => Boolean(r.analysis));
  const sorted = [...analyzed].sort(
    (a, b) => (b.analysis?.compositeScore || 0) - (a.analysis?.compositeScore || 0),
  );
  const totalTablesFound = analyzed.reduce((s, r) => s + (r.analysis?.tableCount || 0), 0);
  const totalNumericFigures = analyzed.reduce(
    (s, r) => s + (r.analysis?.numericTokenCount || 0),
    0,
  );

  const topItems: ResearchSnapshotSummaryItem[] = sorted.slice(0, 25).map((r) => ({
    id: clampString(r.id, 120),
    house: r.house,
    questionNumber: clampString(r.questionNumber, 32),
    subject: clampString(r.subject, 240),
    ministry: clampString(r.ministry, 140),
    sittingDate: clampString(r.sittingDate, 32),
    compositeScore: Number(r.analysis?.compositeScore || 0),
    tableCount: Math.max(0, Math.round(r.analysis?.tableCount || 0)),
    numericTokenCount: Math.max(0, Math.round(r.analysis?.numericTokenCount || 0)),
    pdfUrl: clampString(r.pdfUrl || '', 400),
    suggestedHeadline: clampString(r.analysis?.suggestedHeadline || r.subject, 200),
  }));

  const payload = {
    userId: uid,
    label: clampString(params.label, 160) || 'Research Snapshot',
    houseSelection: params.houseSelection,
    sessionSummary: clampString(params.sessionSummary, 300) || 'Parliament Session',
    totalCollected: params.records.length,
    totalAnalyzed: analyzed.length,
    totalTablesFound,
    totalNumericFigures,
    topItems,
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, SNAPSHOTS_COLLECTION, snapshotId), payload);
    return {
      id: snapshotId,
      ...payload,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteResearchSnapshot(snapshotId: string): Promise<void> {
  const path = `${SNAPSHOTS_COLLECTION}/${snapshotId}`;
  try {
    await deleteDoc(doc(db, SNAPSHOTS_COLLECTION, snapshotId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
