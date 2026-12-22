import { useState } from 'react';
import { ExternalLink, Trash2 } from 'lucide-react';
import type { SavedStoryRecord, StoryStatus } from '../types/parliament.ts';

interface SavedNotesViewProps {
  isSignedIn: boolean;
  onSignIn: () => void;
  stories: SavedStoryRecord[];
  loading: boolean;
  onUpdateStatus: (storyId: string, status: StoryStatus) => Promise<void>;
  onUpdateNote: (storyId: string, notes: string) => Promise<void>;
  onDeleteStory: (storyId: string) => Promise<void>;
}

const FILTERS: Array<{ id: 'ALL' | StoryStatus; label: string }> = [
  { id: 'ALL', label: 'All Saved' },
  { id: 'to_pitch', label: 'To Pitch' },
  { id: 'investigating', label: 'Investigating' },
  { id: 'filed', label: 'Filed' },
  { id: 'archive', label: 'Archive' },
];

export function SavedNotesView({
  isSignedIn,
  onSignIn,
  stories,
  loading,
  onUpdateStatus,
  onUpdateNote,
  onDeleteStory,
}: SavedNotesViewProps) {
  const [filter, setFilter] = useState<'ALL' | StoryStatus>('ALL');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<string>('');
  const [savingId, setSavingId] = useState<string | null>(null);

  if (!isSignedIn) {
    return (
      <section className="max-w-[1380px] mx-auto px-6 py-20 text-center">
        <h2 className="font-serif text-3xl font-semibold text-[#1C1917]">
          Your Saved Notes &amp; Bookmarks
        </h2>
        <p className="mt-3 text-sm text-[#57534E] max-w-lg mx-auto leading-relaxed">
          Sign in with Google to bookmark high-value parliamentary replies, track story statuses
          from pitch to filing, and sync your reporting notes across devices.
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

  const filtered = stories.filter((s) => (filter === 'ALL' ? true : s.storyStatus === filter));

  return (
    <section className="max-w-[1380px] mx-auto px-6 py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-[#E2DBD0]">
        <div>
          <h2 className="font-serif text-3xl font-semibold text-[#1C1917]">
            Saved Notes &amp; Story Pipeline
          </h2>
          <p className="mt-1.5 text-sm text-[#57534E]">
            Track bookmarked Lok Sabha and Rajya Sabha replies with your own reporting notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 bg-[#F4F0E8] border border-[#E2DBD0] p-0.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                filter === f.id
                  ? 'bg-white text-[#1C1917] shadow-xs'
                  : 'text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="py-16 text-center text-sm text-[#78716C]">Loading saved stories…</div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center border-b border-[#E2DBD0]">
          <p className="font-serif text-xl text-[#1C1917]">No saved stories in this view</p>
          <p className="mt-1.5 text-sm text-[#57534E]">
            Bookmark any row from the Research Desk or add notes in the inspection drawer.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[#E2DBD0] border-b border-[#E2DBD0]">
          {filtered.map((story) => {
            const isEditing = editingId === story.id;
            const houseName = story.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha';
            const houseColor = story.house === 'LS' ? 'text-[#8B2E1E]' : 'text-[#1B4332]';

            return (
              <article key={story.id} className="py-6">
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="max-w-3xl">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#57534E] mb-1.5">
                      <span className={`font-semibold ${houseColor}`}>{houseName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{story.sessionLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">Q. {story.questionNumber}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{story.sittingDate}</span>
                      <span aria-hidden="true">·</span>
                      <span>{story.ministry}</span>
                    </div>

                    <h3 className="font-serif text-xl font-semibold text-[#1C1917] leading-snug">
                      {story.suggestedHeadline || story.subject}
                    </h3>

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
                      onChange={(e) =>
                        void onUpdateStatus(story.id, e.target.value as StoryStatus)
                      }
                      className="bg-white border border-[#CFC6B8] px-2.5 py-1.5 text-xs text-[#1C1917]"
                    >
                      <option value="to_pitch">To Pitch</option>
                      <option value="investigating">Investigating</option>
                      <option value="filed">Filed</option>
                      <option value="archive">Archive</option>
                    </select>

                    {story.pdfUrl && (
                      <a
                        href={story.pdfUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-[#CFC6B8] text-[#1C1917] hover:border-[#1C1917]"
                      >
                        PDF <ExternalLink className="w-3 h-3" />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => void onDeleteStory(story.id)}
                      aria-label="Delete saved story"
                      className="p-1.5 text-[#78716C] hover:text-[#8B2E1E] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Personal note inline display/editor */}
                <div className="mt-4 bg-[#F4F0E8] border border-[#E2DBD0] p-4 max-w-3xl">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-medium text-[#57534E]">Journalist notes</span>
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(story.id);
                          setNoteDraft(story.personalNotes || '');
                        }}
                        className="text-xs text-[#8B2E1E] hover:underline cursor-pointer"
                      >
                        {story.personalNotes ? 'Edit notes' : 'Add notes'}
                      </button>
                    )}
                  </div>

                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        rows={4}
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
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
                              setEditingId(null);
                            } finally {
                              setSavingId(null);
                            }
                          }}
                          className="px-3 py-1.5 text-xs font-medium bg-[#8B2E1E] text-white hover:bg-[#722416] cursor-pointer"
                        >
                          {savingId === story.id ? 'Saving…' : 'Save'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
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
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
