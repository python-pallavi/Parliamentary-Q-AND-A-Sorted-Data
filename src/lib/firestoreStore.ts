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
  MatchKind,
  QuestionRecord,
  RelatedDocumentResult,
  ResearchSnapshot,
  ResearchSnapshotSummaryItem,
  SavedStoryRecord,
  StoryStatus,
  TopicGroupRecord,
} from '../types/parliament.ts';

const SAVED_STORIES_COLLECTION = 'savedStories';
const TOPIC_GROUPS_COLLECTION = 'topicGroups';
const SNAPSHOTS_COLLECTION = 'researchSnapshots';

function sanitizeIdPart(raw: string, maxLen = 80): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, maxLen) || 'item';
}

function clampString(raw: string | null | undefined, max: number): string {
  return String(raw ?? '').trim().slice(0, max);
}

function clampStringArray(raw: string[] | undefined, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned = clampString(item, maxLen);
    if (!cleaned) continue;
    const dedupeKey = cleaned.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function buildQuestionKey(questionId: string): string {
  return sanitizeIdPart(questionId, 80);
}

export function buildStoryDocId(userId: string, questionKey: string): string {
  // Keep raw auth UID prefix intact so Firestore rule `isOwnedDeterministicId` matches identically
  const safeKey = sanitizeIdPart(questionKey, Math.max(10, 126 - userId.length));
  return `${userId}__${safeKey}`.slice(0, 128);
}

export function buildTopicGroupId(userId: string, seedQuestionKey: string): string {
  const safeSuffix = sanitizeIdPart(`grp_${seedQuestionKey}`, Math.max(10, 126 - userId.length));
  return `${userId}__${safeSuffix}`.slice(0, 128);
}

function safeHttpsOrEmpty(raw: string | null | undefined, max: number): string {
  const cleaned = clampString(raw, max);
  if (!cleaned) return '';
  try {
    const u = new URL(cleaned);
    return u.protocol === 'https:' ? u.toString().slice(0, max) : '';
  } catch {
    return '';
  }
}

function deriveDefaultTopicTitle(subject: string): string {
  const cleaned = subject
    .replace(/\s+/g, ' ')
    .replace(/[?!.]+$/, '')
    .trim();
  const base = cleaned.length > 72 ? `${cleaned.slice(0, 69).trim()}…` : cleaned;
  return base ? `${base} – Related Questions` : 'Related Parliamentary Questions';
}

export async function fetchUserSavedStories(userId: string): Promise<SavedStoryRecord[]> {
  try {
    const q = query(
      collection(db, SAVED_STORIES_COLLECTION),
      where('userId', '==', userId),
      orderBy('updatedAt', 'desc'),
      limit(150),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SavedStoryRecord, 'id'>) }));
  } catch (error) {
    // Fallback without orderBy if composite index is still building
    try {
      const qFallback = query(
        collection(db, SAVED_STORIES_COLLECTION),
        where('userId', '==', userId),
        limit(150),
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

export async function fetchUserTopicGroups(userId: string): Promise<TopicGroupRecord[]> {
  try {
    const q = query(
      collection(db, TOPIC_GROUPS_COLLECTION),
      where('userId', '==', userId),
      orderBy('updatedAt', 'desc'),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TopicGroupRecord, 'id'>) }));
  } catch {
    try {
      const qFallback = query(
        collection(db, TOPIC_GROUPS_COLLECTION),
        where('userId', '==', userId),
        limit(100),
      );
      const snap = await getDocs(qFallback);
      return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TopicGroupRecord, 'id'>) }));
    } catch (fallbackErr) {
      handleFirestoreError(fallbackErr, OperationType.LIST, TOPIC_GROUPS_COLLECTION);
    }
  }
}

export async function upsertTopicGroup(params: {
  groupId?: string;
  title: string;
  keywords: string[];
  primaryStoryId: string;
  primaryQuestionKey: string;
  excludedQuestionKeys?: string[];
}): Promise<TopicGroupRecord> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Please sign in with Google to save topic groups.');
  }

  const groupId = params.groupId || buildTopicGroupId(uid, params.primaryQuestionKey);
  const ref = doc(db, TOPIC_GROUPS_COLLECTION, groupId);
  const path = `${TOPIC_GROUPS_COLLECTION}/${groupId}`;

  const safeTitle = clampString(params.title, 160) || 'Related Parliamentary Questions';
  const safeKeywords = clampStringArray(params.keywords, 12, 48);
  const safePrimaryStoryId = sanitizeIdPart(params.primaryStoryId, 128);
  const safePrimaryQuestionKey = sanitizeIdPart(params.primaryQuestionKey, 128);
  const safeExcluded = clampStringArray(params.excludedQuestionKeys, 50, 128);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const patch = {
        title: safeTitle,
        keywords: safeKeywords,
        primaryStoryId: safePrimaryStoryId,
        primaryQuestionKey: safePrimaryQuestionKey,
        excludedQuestionKeys: safeExcluded,
        updatedAt: serverTimestamp(),
      };
      await updateDoc(ref, patch);
      return {
        id: groupId,
        ...(existing.data() as Omit<TopicGroupRecord, 'id'>),
        ...patch,
        updatedAt: new Date().toISOString(),
      };
    }

    const createPayload = {
      userId: uid,
      title: safeTitle,
      keywords: safeKeywords,
      primaryStoryId: safePrimaryStoryId,
      primaryQuestionKey: safePrimaryQuestionKey,
      excludedQuestionKeys: safeExcluded,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, createPayload);
    return {
      id: groupId,
      ...createPayload,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addExcludedKeyToGroup(
  groupId: string,
  questionKeyToExclude: string,
  currentExcluded: string[],
): Promise<string[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  const nextExcluded = clampStringArray([...currentExcluded, questionKeyToExclude], 50, 128);
  const path = `${TOPIC_GROUPS_COLLECTION}/${groupId}`;
  try {
    await updateDoc(doc(db, TOPIC_GROUPS_COLLECTION, groupId), {
      excludedQuestionKeys: nextExcluded,
      updatedAt: serverTimestamp(),
    });
    return nextExcluded;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function upsertSavedStory(params: {
  record: QuestionRecord;
  bookmarked: boolean;
  storyStatus: StoryStatus;
  tags: string[];
  personalNotes: string;
  storyAngles?: string[];
  topicGroupId?: string;
  topicGroupTitle?: string;
  matchKind?: MatchKind;
  matchReason?: string;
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
  const storyAngles = clampStringArray(
    params.storyAngles ?? params.record.analysis?.storyAngles,
    10,
    300,
  );
  const tableTitles = clampStringArray(
    params.record.analysis?.extractedTables?.map((t) => t.title),
    8,
    180,
  );
  const askedBy = clampStringArray(params.record.askedBy, 15, 120);
  const docUrl = safeHttpsOrEmpty(params.record.docUrl, 600);
  const pdfUrl = safeHttpsOrEmpty(params.record.pdfUrl, 600);
  const portalUrl =
    safeHttpsOrEmpty(params.record.portalUrl, 300) ||
    (params.record.house === 'RS'
      ? 'https://sansad.in/rs/questions/questions-and-answers'
      : 'https://sansad.in/ls/questions/questions-and-answers');

  const safeTermNumber =
    typeof params.record.termNumber === 'number' && Number.isFinite(params.record.termNumber)
      ? Math.max(0, Math.min(100, Math.round(params.record.termNumber)))
      : 0;
  const safeSessionNumber =
    typeof params.record.sessionNumber === 'number' && Number.isFinite(params.record.sessionNumber)
      ? Math.max(0, Math.min(1000, Math.round(params.record.sessionNumber)))
      : 0;
  const safeSessionYear =
    typeof params.record.sessionYear === 'number' && Number.isFinite(params.record.sessionYear)
      ? Math.max(0, Math.min(2100, Math.round(params.record.sessionYear)))
      : 0;

  const commonUpdatePayload: Record<string, unknown> = {
    bookmarked: Boolean(params.bookmarked),
    storyStatus: params.storyStatus,
    tags,
    personalNotes: clampString(params.personalNotes, 8000),
    askedBy,
    docUrl,
    termNumber: safeTermNumber,
    sessionNumber: safeSessionNumber,
    sessionYear: safeSessionYear,
    compositeScore: Math.max(0, Math.min(100, Number(params.record.analysis?.compositeScore || 0))),
    tableCount: Math.max(0, Math.min(500, Math.round(params.record.analysis?.tableCount || 0))),
    numericTokenCount: Math.max(
      0,
      Math.min(1000000, Math.round(params.record.analysis?.numericTokenCount || 0)),
    ),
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

  if (typeof params.topicGroupId === 'string') {
    commonUpdatePayload.topicGroupId = clampString(params.topicGroupId, 128);
  }
  if (typeof params.topicGroupTitle === 'string') {
    commonUpdatePayload.topicGroupTitle = clampString(params.topicGroupTitle, 160);
  }
  if (typeof params.matchKind === 'string') {
    commonUpdatePayload.matchKind = params.matchKind;
  }
  if (typeof params.matchReason === 'string') {
    commonUpdatePayload.matchReason = clampString(params.matchReason, 240);
  }

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const existingData = existing.data() as Omit<SavedStoryRecord, 'id'>;
      await updateDoc(ref, commonUpdatePayload);
      return {
        id: docId,
        ...existingData,
        ...(commonUpdatePayload as Partial<SavedStoryRecord>),
        updatedAt: new Date().toISOString(),
      };
    }

    const defaultGroupId =
      params.topicGroupId !== undefined ? params.topicGroupId : buildTopicGroupId(uid, questionKey);
    const defaultGroupTitle =
      params.topicGroupTitle !== undefined
        ? params.topicGroupTitle
        : deriveDefaultTopicTitle(params.record.subject);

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
      pdfUrl,
      portalUrl,
      topicGroupId: clampString(defaultGroupId, 128),
      topicGroupTitle: clampString(defaultGroupTitle, 160),
      matchKind: (params.matchKind ?? 'primary') as MatchKind,
      matchReason: clampString(params.matchReason ?? '', 240),
      ...commonUpdatePayload,
      createdAt: serverTimestamp(),
    };

    await setDoc(ref, createPayload);
    return {
      id: docId,
      ...(createPayload as Omit<SavedStoryRecord, 'id'>),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveRelatedDocToGroup(params: {
  related: RelatedDocumentResult;
  groupId: string;
  groupTitle: string;
  storyStatus?: StoryStatus;
}): Promise<SavedStoryRecord> {
  const record: QuestionRecord = {
    id: params.related.id,
    house: params.related.house,
    termNumber: params.related.termNumber,
    sessionNumber: params.related.sessionNumber,
    sessionYear: params.related.sessionYear,
    sessionLabel: params.related.sessionLabel,
    questionNumber: params.related.questionNumber,
    questionType: params.related.questionType,
    subject: params.related.subject,
    ministry: params.related.ministry,
    askedBy: params.related.askedBy,
    sittingDate: params.related.sittingDate,
    questionText: null,
    answerText: null,
    pdfUrl: params.related.pdfUrl,
    docUrl: params.related.docUrl,
    portalUrl: params.related.portalUrl,
    status: 'indexed',
  };

  return upsertSavedStory({
    record,
    bookmarked: true,
    storyStatus: params.storyStatus ?? 'to_pitch',
    tags: [],
    personalNotes: '',
    topicGroupId: params.groupId,
    topicGroupTitle: params.groupTitle,
    matchKind: params.related.matchKind,
    matchReason: params.related.matchReason,
  });
}

export async function updateSavedStoryFields(
  storyId: string,
  updates: {
    bookmarked?: boolean;
    storyStatus?: StoryStatus;
    tags?: string[];
    personalNotes?: string;
    storyAngles?: string[];
    topicGroupId?: string;
    topicGroupTitle?: string;
    matchKind?: MatchKind;
    matchReason?: string;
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
  if (Array.isArray(updates.storyAngles)) {
    patch.storyAngles = clampStringArray(updates.storyAngles, 10, 300);
  }
  if (typeof updates.topicGroupId === 'string') {
    patch.topicGroupId = clampString(updates.topicGroupId, 128);
  }
  if (typeof updates.topicGroupTitle === 'string') {
    patch.topicGroupTitle = clampString(updates.topicGroupTitle, 160);
  }
  if (typeof updates.matchKind === 'string') {
    patch.matchKind = updates.matchKind;
  }
  if (typeof updates.matchReason === 'string') {
    patch.matchReason = clampString(updates.matchReason, 240);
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

  const snapshotId = sanitizeIdPart(`snap_${Date.now()}_${uid.slice(0, 8)}`, 128);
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
    pdfUrl: safeHttpsOrEmpty(r.pdfUrl, 400),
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
