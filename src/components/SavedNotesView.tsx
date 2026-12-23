import { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FolderOpen,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { buildQuestionKey } from '../lib/firestoreStore.ts';
import type {
  RelatedDocumentResult,
  RelatedSearchResponse,
  SavedStoryRecord,
  StoryStatus,
  TopicGroupRecord,
} from '../types/parliament.ts';

interface SavedNotesViewProps {
  isSignedIn: boolean;
  onSignIn: () => void;
  stories: SavedStoryRecord[];
  topicGroups: TopicGroupRecord[];
  loading: boolean;
  relatedCache: Record<string, RelatedSearchResponse>;
  relatedLoadingIds: Set<string>;
  relatedErrors: Record<string, string>;
  onFindRelated: (story: SavedStoryRecord, options?: { force?: boolean; manualQuery?: string }) => Promise<RelatedSearchResponse | null>;
  onBookmarkRelated: (
    parentStory: SavedStoryRecord,
    related: RelatedDocumentResult,
    suggestedGroupTitle?: string,
  ) => Promise<void>;
  onRemoveFromGroup: (story: SavedStoryRecord, groupId: string) => Promise<void>;
  onUpdateStatus: (storyId: string, status: StoryStatus) => Promise<void>;
  onUpdateNote: (storyId: string, notes: string) => Promise<void>;
  onUpdateAngles: (storyId: string, angles: string[]) => Promise<void>;
  onDeleteStory: (storyId: string) => Promise<void>;
}

const STATUS_FILTERS: Array<{ id: 'ALL' | StoryStatus; label: string }> = [
  { id: 'ALL', label: 'All Saved' },
  { id: 'to_pitch', label: 'To Pitch' },
  { id: 'investigating', label: 'Investigating' },
  { id: 'filed', label: 'Filed' },
  { id: 'archive', label: 'Archive' },
];

function isSafeHttpsUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

function getPreferredDocLink(item: { pdfUrl?: string | null; docUrl?: string | null; portalUrl?: string | null }): {
  url: string | null;
  label: string;
} {
  if (isSafeHttpsUrl(item.pdfUrl)) return { url: item.pdfUrl!, label: 'PDF' };
  if (isSafeHttpsUrl(item.docUrl)) return { url: item.docUrl!, label: 'DOCX' };
  if (isSafeHttpsUrl(item.portalUrl)) return { url: item.portalUrl!, label: 'Portal' };
  return { url: null, label: '' };
}

function formatMatchBadge(kind: string | undefined): { label: string; className: string } | null {
  switch (kind) {
    case 'exact':
      return { label: 'Exact match', className: 'bg-[#E9F2EC] text-[#1B4332] border-[#B7D3C2]' };
    case 'broader':
      return { label: 'Broader related', className: 'bg-[#F5EFE6] text-[#78350F] border-[#DFD1B8]' };
    case 'manual':
      return { label: 'Added manually', className: 'bg-[#EFEAE1] text-[#57534E] border-[#CFC6B8]' };
    default:
      return null;
  }
}

export function SavedNotesView({
  isSignedIn,
  onSignIn,
  stories,
  topicGroups,
  loading,
  relatedCache,
  relatedLoadingIds,
  relatedErrors,
  onFindRelated,
  onBookmarkRelated,
  onRemoveFromGroup,
  onUpdateStatus,
  onUpdateNote,
  onUpdateAngles,
  onDeleteStory,
}: SavedNotesViewProps) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | StoryStatus>('ALL');
  const [houseFilter, setHouseFilter] = useState<'ALL' | 'LS' | 'RS'>('ALL');
  const [ministryFilter, setMinistryFilter] = useState<string>('');
  const [sessionFilter, setSessionFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<string>('');
  const [editingAnglesId, setEditingAnglesId] = useState<string | null>(null);
  const [anglesDraft, setAnglesDraft] = useState<string>('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [expandedRelatedIds, setExpandedRelatedIds] = useState<Record<string, boolean>>({});
  const [manualQueryDrafts, setManualQueryDrafts] = useState<Record<string, string>>({});
  const [manualResultsByStory, setManualResultsByStory] = useState<
    Record<string, { query: string; items: RelatedDocumentResult[]; loading: boolean; error?: string }>
  >({});
  const [bookmarkingKey, setBookmarkingKey] = useState<string | null>(null);

  const groupMap = useMemo(() => {
    const m = new Map<string, TopicGroupRecord>();
    for (const g of topicGroups) m.set(g.id, g);
    return m;
  }, [topicGroups]);

  const savedKeysByGroup = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const s of stories) {
      if (!s.topicGroupId || !s.bookmarked) continue;
      let set = m.get(s.topicGroupId);
      if (!set) {
        set = new Set<string>();
        m.set(s.topicGroupId, set);
      }
      set.add(s.questionKey);
    }
    return m;
  }, [stories]);

  const availableMinistries = useMemo(
    () => Array.from(new Set(stories.map((s) => s.ministry).filter(Boolean))).sort(),
    [stories],
  );
  const availableSessions = useMemo(
    () => Array.from(new Set(stories.map((s) => s.sessionLabel).filter(Boolean))).sort().reverse(),
    [stories],
  );

  // Auto-open related panel for the most recent story on first load if cache already has results
  useEffect(() => {
    const firstWithCache = stories.find((s) => relatedCache[s.id]);
    if (firstWithCache && Object.keys(expandedRelatedIds).length === 0) {
      setExpandedRelatedIds({ [firstWithCache.id]: true });
    }
  }, [stories, relatedCache]);

  if (!isSignedIn) {
    return (
      <section className="max-w-[1380px] mx-auto px-6 py-20 text-center">
        <h2 className="font-serif text-3xl font-semibold text-[#1C1917]">
          Your Saved Stories &amp; Notes
        </h2>
        <p className="mt-3 text-sm text-[#57534E] max-w-lg mx-auto leading-relaxed">
          Sign in with Google to bookmark parliamentary replies, organize related Lok Sabha and
          Rajya Sabha questions into topic groups, and track stories from pitch to filing.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="mt-6 px-5 py-2.5 text-sm font-medium bg-[#8B2E1E] text-white hover:bg-[#722416] cursor-pointer"
        >
          Sign In with Google
        </button>
      </section>
    );
  }

  const statusCounts = stories.reduce(
    (acc, s) => {
      acc.ALL += 1;
      acc[s.storyStatus] = (acc[s.storyStatus] || 0) + 1;
      return acc;
    },
    { ALL: 0, to_pitch: 0, investigating: 0, filed: 0, archive: 0 } as Record<
      'ALL' | StoryStatus,
      number
    >,
  );

  const q = searchQuery.trim().toLowerCase();
  const filtered = stories.filter((s) => {
    if (statusFilter !== 'ALL' && s.storyStatus !== statusFilter) return false;
    if (houseFilter !== 'ALL' && s.house !== houseFilter) return false;
    if (ministryFilter && s.ministry !== ministryFilter) return false;
    if (sessionFilter && s.sessionLabel !== sessionFilter) return false;
    if (!q) return true;
    const hay = [
      s.suggestedHeadline,
      s.subject,
      s.ministry,
      s.sessionLabel,
      s.questionNumber,
      (s.askedBy || []).join(' '),
      s.personalNotes,
      (s.storyAngles || []).join(' '),
      s.tags.join(' '),
      s.topicGroupTitle || '',
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  // Group filtered stories by topicGroupId while preserving insertion order
  const sections: Array<{
    groupId: string;
    groupTitle: string;
    groupRecord?: TopicGroupRecord;
    items: SavedStoryRecord[];
  }> = [];
  const sectionIdxMap = new Map<string, number>();

  for (const story of filtered) {
    const gId = story.topicGroupId || '';
    if (gId) {
      const existingIdx = sectionIdxMap.get(gId);
      if (existingIdx !== undefined) {
        sections[existingIdx].items.push(story);
        continue;
      }
      const gRec = groupMap.get(gId);
      const title =
        gRec?.title ||
        story.topicGroupTitle ||
        relatedCache[story.id]?.topicTitle ||
        `${story.subject.slice(0, 65)} – Related Questions`;
      sectionIdxMap.set(gId, sections.length);
      sections.push({
        groupId: gId,
        groupTitle: title,
        groupRecord: gRec,
        items: [story],
      });
    } else {
      sections.push({
        groupId: '',
        groupTitle: '',
        items: [story],
      });
    }
  }

  const toggleRelatedPanel = async (story: SavedStoryRecord) => {
    const nextOpen = !expandedRelatedIds[story.id];
    setExpandedRelatedIds((prev) => ({ ...prev, [story.id]: nextOpen }));
    if (nextOpen && !relatedCache[story.id] && !relatedLoadingIds.has(story.id)) {
      await onFindRelated(story);
    }
  };

  const handleManualSearch = async (story: SavedStoryRecord) => {
    const term = (manualQueryDrafts[story.id] || '').trim();
    if (term.length < 2) return;
    setManualResultsByStory((prev) => ({
      ...prev,
      [story.id]: { query: term, items: [], loading: true },
    }));
    const res = await onFindRelated(story, { manualQuery: term });
    if (res) {
      setManualResultsByStory((prev) => ({
        ...prev,
        [story.id]: {
          query: term,
          items: res.manualMatches || [],
          loading: false,
        },
      }));
    } else {
      setManualResultsByStory((prev) => ({
        ...prev,
        [story.id]: {
          query: term,
          items: [],
          loading: false,
          error: 'Could not search right now. Please try again.',
        },
      }));
    }
  };

  const renderRelatedItem = (
    parentStory: SavedStoryRecord,
    rel: RelatedDocumentResult,
    groupId: string,
    groupTitle: string,
  ) => {
    const relKey = buildQuestionKey(rel.id);
    const alreadySaved =
      (groupId && savedKeysByGroup.get(groupId)?.has(relKey)) ||
      stories.some((s) => s.questionKey === relKey && s.topicGroupId === groupId && s.bookmarked);
    const busy = bookmarkingKey === `${parentStory.id}:${rel.id}`;
    const link = getPreferredDocLink(rel);
    const houseName = rel.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha';
    const houseColor = rel.house === 'LS' ? 'text-[#8B2E1E]' : 'text-[#1B4332]';

    return (
      <div
        key={rel.id}
        className="bg-white border border-[#E2DBD0] p-3.5 flex flex-col md:flex-row md:items-start justify-between gap-3"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#57534E] mb-1">
            <span className={`font-semibold ${houseColor}`}>{houseName}</span>
            <span aria-hidden="true">·</span>
            <span>{rel.sessionLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">Q. {rel.questionNumber}</span>
            {rel.sittingDate && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{rel.sittingDate}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{rel.ministry}</span>
          </div>

          <p className="text-[13px] font-medium text-[#1C1917] leading-snug">{rel.subject}</p>

          {rel.matchReason && (
            <p className="mt-1 text-[11px] text-[#78716C]">{rel.matchReason}</p>
          )}
          {rel.excerpt && (
            <p className="mt-1.5 text-xs text-[#57534E] leading-relaxed border-l-2 border-[#E2DBD0] pl-2.5 line-clamp-2">
              {rel.excerpt}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {link.url && (
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-[#CFC6B8] text-[#1C1917] hover:border-[#1C1917] whitespace-nowrap"
            >
              {link.label} <ExternalLink className="w-3 h-3" />
            </a>
          )}

          <button
            type="button"
            disabled={busy || Boolean(alreadySaved)}
            onClick={async () => {
              setBookmarkingKey(`${parentStory.id}:${rel.id}`);
              try {
                await onBookmarkRelated(parentStory, rel, groupTitle);
              } finally {
                setBookmarkingKey(null);
              }
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border whitespace-nowrap transition-colors ${
              alreadySaved
                ? 'bg-[#E9F2EC] text-[#1B4332] border-[#B7D3C2] cursor-default'
                : 'bg-[#8B2E1E] text-white border-[#8B2E1E] hover:bg-[#722416] cursor-pointer disabled:opacity-50'
            }`}
          >
            <Bookmark className={`w-3 h-3 ${alreadySaved ? 'fill-current' : ''}`} />
            {alreadySaved ? 'In group' : busy ? 'Adding…' : 'Add to group'}
          </button>
        </div>
      </div>
    );
  };

  const renderStoryCard = (story: SavedStoryRecord, isInMultiGroup: boolean, activeGroupId: string, activeGroupTitle: string) => {
    const isEditingNote = editingNoteId === story.id;
    const isEditingAngles = editingAnglesId === story.id;
    const isRelatedOpen = Boolean(expandedRelatedIds[story.id]);
    const isConfirmingDelete = confirmDeleteId === story.id;

    const houseName = story.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha';
    const houseColor = story.house === 'LS' ? 'text-[#8B2E1E]' : 'text-[#1B4332]';
    const docLink = getPreferredDocLink(story);
    const badge = isInMultiGroup ? formatMatchBadge(story.matchKind) : null;
    const related = relatedCache[story.id];
    const isLoadingRelated = relatedLoadingIds.has(story.id);
    const relatedError = relatedErrors[story.id];
    const manualState = manualResultsByStory[story.id];
    const excludedSet = new Set(groupMap.get(activeGroupId)?.excludedQuestionKeys || []);

    const exactList = (related?.exactMatches || []).filter(
      (r) => !excludedSet.has(buildQuestionKey(r.id)),
    );
    const broaderList = (related?.broaderMatches || []).filter(
      (r) => !excludedSet.has(buildQuestionKey(r.id)),
    );

    return (
      <article key={story.id} className="p-5 sm:p-6 bg-white">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="max-w-3xl min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#57534E] mb-1.5">
              <span className={`font-semibold ${houseColor}`}>{houseName}</span>
              <span aria-hidden="true">·</span>
              <span>{story.sessionLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">Q. {story.questionNumber}</span>
              {story.sittingDate && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{story.sittingDate}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{story.ministry}</span>
              {badge && (
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-medium border ${badge.className}`}
                >
                  {badge.label}
                </span>
              )}
            </div>

            <h3 className="font-serif text-xl font-semibold text-[#1C1917] leading-snug">
              {story.suggestedHeadline || story.subject}
            </h3>

            {story.askedBy && story.askedBy.length > 0 && (
              <p className="mt-1 text-xs text-[#57534E]">
                Asked by: <span className="font-medium text-[#1C1917]">{story.askedBy.join('; ')}</span>
              </p>
            )}

            {story.newsroomSummary && (
              <p className="mt-2 text-sm text-[#57534E] leading-relaxed">
                {story.newsroomSummary}
              </p>
            )}

            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-[#78716C]">
              <span>Score {story.compositeScore.toFixed(1)}</span>
              <span aria-hidden="true">·</span>
              <span>{story.tableCount} tables</span>
              <span aria-hidden="true">·</span>
              <span>{story.numericTokenCount} figures</span>
              {story.tags.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-sans text-[#57534E]">{story.tags.join(', ')}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Story workflow status"
              value={story.storyStatus}
              onChange={(e) => void onUpdateStatus(story.id, e.target.value as StoryStatus)}
              className="bg-white border border-[#CFC6B8] px-2.5 py-1.5 text-xs text-[#1C1917] cursor-pointer"
            >
              <option value="to_pitch">To Pitch</option>
              <option value="investigating">Investigating</option>
              <option value="filed">Filed</option>
              <option value="archive">Archive</option>
            </select>

            {isSafeHttpsUrl(story.docUrl) && (
              <a
                href={story.docUrl!}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-[#CFC6B8] text-[#57534E] hover:text-[#1C1917] hover:border-[#1C1917]"
              >
                DOCX <ExternalLink className="w-3 h-3" />
              </a>
            )}

            {docLink.url && (
              <a
                href={docLink.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-[#CFC6B8] text-[#8B2E1E] hover:border-[#8B2E1E]"
              >
                {docLink.label} <ExternalLink className="w-3 h-3" />
              </a>
            )}

            {isInMultiGroup && story.matchKind !== 'primary' && activeGroupId && (
              <button
                type="button"
                title="Remove from this topic group"
                onClick={() => void onRemoveFromGroup(story, activeGroupId)}
                className="inline-flex items-center gap-1 px-2 py-1.5 text-xs text-[#57534E] border border-[#E2DBD0] hover:border-[#8B2E1E] hover:text-[#8B2E1E] cursor-pointer"
              >
                <X className="w-3 h-3" /> Ungroup
              </button>
            )}

            {isConfirmingDelete ? (
              <div className="inline-flex items-center gap-1.5 bg-[#FDF2F0] border border-[#E6B8B0] px-2 py-1">
                <span className="text-[11px] font-medium text-[#8B2E1E]">Delete?</span>
                <button
                  type="button"
                  disabled={deletingId === story.id}
                  onClick={async () => {
                    setDeletingId(story.id);
                    try {
                      await onDeleteStory(story.id);
                      setConfirmDeleteId(null);
                    } finally {
                      setDeletingId(null);
                    }
                  }}
                  className="text-[11px] font-semibold text-[#8B2E1E] hover:underline cursor-pointer disabled:opacity-50"
                >
                  {deletingId === story.id ? 'Removing…' : 'Confirm'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(null)}
                  className="text-[11px] text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteId(story.id)}
                aria-label="Delete saved story"
                className="p-1.5 text-[#78716C] hover:text-[#8B2E1E] cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Notes & Story Angles side-by-side on desktop */}
        <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Personal Reporting Notes */}
          <div className="bg-[#F4F0E8] border border-[#E2DBD0] p-4">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-semibold text-[#57534E]">Personal reporting notes</span>
              {!isEditingNote && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingNoteId(story.id);
                    setNoteDraft(story.personalNotes || '');
                  }}
                  className="text-xs text-[#8B2E1E] hover:underline cursor-pointer"
                >
                  {story.personalNotes ? 'Edit notes' : 'Add notes'}
                </button>
              )}
            </div>

            {isEditingNote ? (
              <div className="space-y-2">
                <textarea
                  rows={4}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="Write reporting leads, follow-ups, RTI ideas, or quotes to verify…"
                  className="w-full bg-white border border-[#CFC6B8] p-2.5 text-sm text-[#1C1917] focus:outline-none focus:border-[#8B2E1E]"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingId === story.id}
                    onClick={async () => {
                      setSavingId(story.id);
                      try {
                        await onUpdateNote(story.id, noteDraft);
                        setEditingNoteId(null);
                      } finally {
                        setSavingId(null);
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-medium bg-[#8B2E1E] text-white hover:bg-[#722416] cursor-pointer disabled:opacity-50"
                  >
                    {savingId === story.id ? 'Saving…' : 'Save notes'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingNoteId(null)}
                    className="px-3 py-1.5 text-xs text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-[#1C1917] whitespace-pre-line leading-relaxed">
                {story.personalNotes || 'No personal notes recorded yet.'}
              </p>
            )}
          </div>

          {/* Possible Story Angles */}
          <div className="bg-[#FBF9F5] border border-[#E2DBD0] p-4">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-semibold text-[#57534E]">Possible story angles</span>
              {!isEditingAngles && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingAnglesId(story.id);
                    setAnglesDraft((story.storyAngles || []).join('\n'));
                  }}
                  className="text-xs text-[#8B2E1E] hover:underline cursor-pointer"
                >
                  {story.storyAngles?.length ? 'Edit angles' : 'Add angles'}
                </button>
              )}
            </div>

            {isEditingAngles ? (
              <div className="space-y-2">
                <textarea
                  rows={4}
                  value={anglesDraft}
                  onChange={(e) => setAnglesDraft(e.target.value)}
                  placeholder="Add one story angle or headline idea per line (up to 10)…"
                  className="w-full bg-white border border-[#CFC6B8] p-2.5 text-sm text-[#1C1917] focus:outline-none focus:border-[#8B2E1E]"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingId === story.id}
                    onClick={async () => {
                      setSavingId(story.id);
                      const parsed = anglesDraft
                        .split('\n')
                        .map((l) => l.trim())
                        .filter(Boolean)
                        .slice(0, 10);
                      try {
                        await onUpdateAngles(story.id, parsed);
                        setEditingAnglesId(null);
                      } finally {
                        setSavingId(null);
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-medium bg-[#1B4332] text-white hover:bg-[#143326] cursor-pointer disabled:opacity-50"
                  >
                    {savingId === story.id ? 'Saving…' : 'Save angles'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingAnglesId(null)}
                    className="px-3 py-1.5 text-xs text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : story.storyAngles && story.storyAngles.length > 0 ? (
              <ul className="space-y-1.5 text-sm text-[#1C1917] list-disc pl-4 leading-snug">
                {story.storyAngles.map((a, idx) => (
                  <li key={idx}>{a}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[#78716C]">No story angles added yet.</p>
            )}
          </div>
        </div>

        {/* Related Documents Panel */}
        <div className="mt-4 border-t border-[#E2DBD0] pt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => void toggleRelatedPanel(story)}
              className="inline-flex items-center gap-2 text-xs font-semibold text-[#1C1917] hover:text-[#8B2E1E] cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5 text-[#8B2E1E]" />
              Related Documents (All LS &amp; RS Sessions)
              {related && (
                <span className="font-mono text-[11px] font-normal text-[#57534E]">
                  ({exactList.length} exact · {broaderList.length} broader)
                </span>
              )}
              {isRelatedOpen ? (
                <ChevronUp className="w-3.5 h-3.5 text-[#78716C]" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-[#78716C]" />
              )}
            </button>

            {isRelatedOpen && (
              <button
                type="button"
                disabled={isLoadingRelated}
                onClick={() => void onFindRelated(story, { force: true })}
                className="inline-flex items-center gap-1 text-[11px] text-[#57534E] hover:text-[#1C1917] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${isLoadingRelated ? 'animate-spin' : ''}`} />
                Refresh matches
              </button>
            )}
          </div>

          {isRelatedOpen && (
            <div className="mt-3 bg-[#FBF9F5] border border-[#E2DBD0] p-4 space-y-5">
              {/* Manual Search to add any LS/RS Q&A to this group */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleManualSearch(story);
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={manualQueryDrafts[story.id] || ''}
                    onChange={(e) =>
                      setManualQueryDrafts((prev) => ({ ...prev, [story.id]: e.target.value }))
                    }
                    placeholder="Search across all LS & RS sessions to add manually (e.g. NDPS, heroin, border)…"
                    className="w-full bg-white border border-[#CFC6B8] pl-9 pr-3 py-1.5 text-xs text-[#1C1917] focus:outline-none focus:border-[#8B2E1E]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={manualState?.loading || (manualQueryDrafts[story.id] || '').trim().length < 2}
                  className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium bg-[#1C1917] text-white hover:bg-[#3A3532] whitespace-nowrap cursor-pointer disabled:opacity-40"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {manualState?.loading ? 'Searching…' : 'Search & Add'}
                </button>
              </form>

              {/* Manual Search Results */}
              {manualState && !manualState.loading && (
                <div className="space-y-2 border-b border-[#E2DBD0] pb-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-[#1C1917]">
                      Search results for &ldquo;{manualState.query}&rdquo; ({manualState.items.length})
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setManualResultsByStory((prev) => {
                          const next = { ...prev };
                          delete next[story.id];
                          return next;
                        })
                      }
                      className="text-[11px] text-[#78716C] hover:text-[#1C1917] cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                  {manualState.error ? (
                    <p className="text-xs text-[#8B2E1E]">{manualState.error}</p>
                  ) : manualState.items.length === 0 ? (
                    <p className="text-xs text-[#78716C]">
                      No matching questions found across Lok Sabha or Rajya Sabha.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {manualState.items.slice(0, 10).map((rel) =>
                        renderRelatedItem(parentStoryRef(story), rel, activeGroupId, activeGroupTitle),
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Automatic Discovery Status */}
              {isLoadingRelated ? (
                <p className="text-xs text-[#57534E] py-3">
                  Searching across past and current Lok Sabha and Rajya Sabha sessions…
                </p>
              ) : relatedError ? (
                <p className="text-xs text-[#8B2E1E]">{relatedError}</p>
              ) : related ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#78716C]">
                    <span>
                      Topic: <strong className="text-[#1C1917] font-medium">{related.topicTitle}</strong>
                    </span>
                    <span className="font-mono">
                      Searched {related.searchedSessions.lsSessions} LS &amp; {related.searchedSessions.rsSessions} RS sessions
                      {related.searchedSessions.yearsCovered.length > 0 &&
                        ` · Years: ${related.searchedSessions.yearsCovered.slice(0, 6).join(', ')}`}
                    </span>
                  </div>

                  {/* Exact Topic Matches */}
                  <div>
                    <h4 className="text-xs font-semibold text-[#1B4332] mb-2">
                      Exact Topic Matches ({exactList.length})
                    </h4>
                    {exactList.length === 0 ? (
                      <p className="text-xs text-[#78716C]">
                        No exact multi-session matches found yet. Try the manual search box above.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {exactList.map((rel) =>
                          renderRelatedItem(story, rel, activeGroupId, activeGroupTitle || related.topicTitle),
                        )}
                      </div>
                    )}
                  </div>

                  {/* Broader Related Topics */}
                  {broaderList.length > 0 && (
                    <div>
                      <h4 className="text-xs font-semibold text-[#78350F] mb-2">
                        Broader Related Topics ({broaderList.length})
                      </h4>
                      <div className="space-y-2">
                        {broaderList.map((rel) =>
                          renderRelatedItem(story, rel, activeGroupId, activeGroupTitle || related.topicTitle),
                        )}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-[#78716C]">
                  Click &ldquo;Refresh matches&rdquo; to scan Lok Sabha and Rajya Sabha archives.
                </p>
              )}
            </div>
          )}
        </div>
      </article>
    );
  };

  function parentStoryRef(story: SavedStoryRecord): SavedStoryRecord {
    return story;
  }

  return (
    <section className="max-w-[1380px] mx-auto px-4 sm:px-6 py-8 sm:py-10">
      {/* Masthead */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-[#E2DBD0]">
        <div>
          <h2 className="font-serif text-3xl font-semibold text-[#1C1917]">
            Saved Stories &amp; Notes
          </h2>
          <p className="mt-1.5 text-sm text-[#57534E]">
            Manage bookmarked Lok Sabha and Rajya Sabha replies, story angles, status pipeline, and
            cross-session related PDFs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 bg-[#F4F0E8] border border-[#E2DBD0] p-0.5">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                statusFilter === f.id
                  ? 'bg-white text-[#1C1917] shadow-xs'
                  : 'text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              {f.label}{' '}
              <span className="font-mono text-[10px] text-[#78716C] ml-0.5">
                {statusCounts[f.id]}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Search & Multi-Facet Filters */}
      <div className="py-4 border-b border-[#E2DBD0] flex flex-col md:flex-row md:items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search saved headlines, MP names, topics, notes…"
            className="w-full bg-white border border-[#CFC6B8] pl-9 pr-3 py-2 text-xs text-[#1C1917] focus:outline-none focus:border-[#8B2E1E]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by House"
            value={houseFilter}
            onChange={(e) => setHouseFilter(e.target.value as 'ALL' | 'LS' | 'RS')}
            className="bg-white border border-[#CFC6B8] px-2.5 py-2 text-xs text-[#1C1917]"
          >
            <option value="ALL">All Houses</option>
            <option value="LS">Lok Sabha</option>
            <option value="RS">Rajya Sabha</option>
          </select>

          <select
            aria-label="Filter by Ministry"
            value={ministryFilter}
            onChange={(e) => setMinistryFilter(e.target.value)}
            className="bg-white border border-[#CFC6B8] px-2.5 py-2 text-xs text-[#1C1917] max-w-[220px]"
          >
            <option value="">All Ministries</option>
            {availableMinistries.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Session"
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value)}
            className="bg-white border border-[#CFC6B8] px-2.5 py-2 text-xs text-[#1C1917] max-w-[220px]"
          >
            <option value="">All Sessions</option>
            {availableSessions.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          {(houseFilter !== 'ALL' || ministryFilter || sessionFilter || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setHouseFilter('ALL');
                setMinistryFilter('');
                setSessionFilter('');
                setSearchQuery('');
              }}
              className="text-xs text-[#8B2E1E] hover:underline px-2 cursor-pointer"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="py-16 text-center text-sm text-[#78716C]">Loading saved stories…</div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center border-b border-[#E2DBD0]">
          <p className="font-serif text-xl text-[#1C1917]">No saved stories match this view</p>
          <p className="mt-1.5 text-sm text-[#57534E]">
            Click the Bookmark icon on any row in the Research Desk, or clear your filters above.
          </p>
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {sections.map((section, sIdx) => {
            const isMulti = section.items.length > 1;
            const key = section.groupId || section.items[0]?.id || String(sIdx);
            return (
              <div
                key={key}
                className="border border-[#E2DBD0] bg-white divide-y divide-[#E2DBD0]"
              >
                {isMulti && (
                  <div className="px-5 py-3 bg-[#F4F0E8] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FolderOpen className="w-4 h-4 text-[#8B2E1E] shrink-0" />
                      <h3 className="font-serif text-base font-semibold text-[#1C1917] truncate">
                        {section.groupTitle}
                      </h3>
                    </div>
                    <span className="font-mono text-xs text-[#57534E] shrink-0">
                      {section.items.length} grouped PDFs
                    </span>
                  </div>
                )}

                {section.items.map((story) =>
                  renderStoryCard(
                    story,
                    isMulti,
                    section.groupId,
                    section.groupTitle,
                  ),
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
