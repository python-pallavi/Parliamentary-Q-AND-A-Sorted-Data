import { useEffect, useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  Download,
  ExternalLink,
  RotateCcw,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import { getFriendlyFirestoreMessage } from '../firebase.ts';
import { downloadTableCsv, tableToTsv } from '../lib/exports.ts';
import { formatContentCategory } from '../lib/scoring.ts';
import type {
  AnalysisSource,
  QuestionRecord,
  SavedStoryRecord,
  StoryStatus,
} from '../types/parliament.ts';

type DrawerTab = 'brief' | 'tables' | 'score' | 'notes';

interface InspectionDrawerProps {
  record: QuestionRecord;
  savedStory: SavedStoryRecord | undefined;
  isSignedIn: boolean;
  onSignIn: () => void;
  onClose: () => void;
  onRetryAnalyze: (record: QuestionRecord) => void;
  onEnhanceAi: (record: QuestionRecord) => Promise<void>;
  onSaveNotes: (payload: {
    record: QuestionRecord;
    bookmarked: boolean;
    storyStatus: StoryStatus;
    tags: string[];
    personalNotes: string;
    storyAngles: string[];
  }) => Promise<void>;
}

const STATUS_LABELS: Array<{ id: StoryStatus; label: string }> = [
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

function formatAnalysisSource(source: AnalysisSource): string {
  switch (source) {
    case 'local_docx':
      return 'Official DOCX';
    case 'local_pdf':
      return 'Official PDF';
    case 'local_text':
      return 'Portal Text';
    case 'gemini_ai':
      return 'AI Brief';
  }
}

export function InspectionDrawer({
  record,
  savedStory,
  isSignedIn,
  onSignIn,
  onClose,
  onRetryAnalyze,
  onEnhanceAi,
  onSaveNotes,
}: InspectionDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>('brief');
  const [copiedTableIdx, setCopiedTableIdx] = useState<number | null>(null);
  const [enhancingAi, setEnhancingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [bookmarked, setBookmarked] = useState<boolean>(savedStory?.bookmarked ?? false);
  const [storyStatus, setStoryStatus] = useState<StoryStatus>(savedStory?.storyStatus ?? 'to_pitch');
  const [tagsInput, setTagsInput] = useState<string>((savedStory?.tags || []).join(', '));
  const [personalNotes, setPersonalNotes] = useState<string>(savedStory?.personalNotes ?? '');
  const [storyAnglesInput, setStoryAnglesInput] = useState<string>(
    ((savedStory?.storyAngles && savedStory.storyAngles.length > 0
      ? savedStory.storyAngles
      : record.analysis?.storyAngles) || []
    ).join('\n'),
  );
  const [savingNotes, setSavingNotes] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ text: string; isError: boolean } | null>(null);

  // Sync draft state when selecting a different record or when saved record loads
  useEffect(() => {
    setBookmarked(savedStory?.bookmarked ?? false);
    setStoryStatus(savedStory?.storyStatus ?? 'to_pitch');
    setTagsInput((savedStory?.tags || []).join(', '));
    setPersonalNotes(savedStory?.personalNotes ?? '');
    setStoryAnglesInput(
      ((savedStory?.storyAngles && savedStory.storyAngles.length > 0
        ? savedStory.storyAngles
        : record.analysis?.storyAngles) || []
      ).join('\n'),
    );
    setSaveMessage(null);
    setAiError(null);
  }, [record.id, savedStory?.id]);

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const analysis = record.analysis;
  const houseName = record.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha';
  const houseColor = record.house === 'LS' ? 'text-[#8B2E1E]' : 'text-[#1B4332]';
  const officialUrl = isSafeHttpsUrl(record.pdfUrl)
    ? record.pdfUrl!
    : isSafeHttpsUrl(record.portalUrl)
      ? record.portalUrl
      : 'https://sansad.in';

  const handleCopyTsv = async (idx: number) => {
    if (!analysis?.extractedTables[idx]) return;
    try {
      await navigator.clipboard.writeText(tableToTsv(analysis.extractedTables[idx]));
      setCopiedTableIdx(idx);
      setTimeout(() => setCopiedTableIdx((curr) => (curr === idx ? null : curr)), 1800);
    } catch {
      setCopiedTableIdx(null);
    }
  };

  const handleEnhance = async () => {
    setEnhancingAi(true);
    setAiError(null);
    try {
      await onEnhanceAi(record);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate AI brief.');
    } finally {
      setEnhancingAi(false);
    }
  };

  const handleSave = async (overrideBookmarked?: boolean) => {
    if (!isSignedIn) {
      onSignIn();
      return;
    }
    setSavingNotes(true);
    setSaveMessage(null);
    const nextBookmarked = overrideBookmarked !== undefined ? overrideBookmarked : bookmarked;
    try {
      const parsedTags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 8);
      const parsedAngles = storyAnglesInput
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 10);
      await onSaveNotes({
        record,
        bookmarked: nextBookmarked,
        storyStatus,
        tags: parsedTags,
        personalNotes,
        storyAngles: parsedAngles,
      });
      setBookmarked(nextBookmarked);
      setSaveMessage({
        text: nextBookmarked ? 'Story saved successfully!' : 'Changes saved.',
        isError: false,
      });
    } catch (err) {
      setSaveMessage({
        text: getFriendlyFirestoreMessage(err, 'Unable to save story. Please try again.'),
        isError: true,
      });
    } finally {
      setSavingNotes(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-[#1C1917]/30 backdrop-blur-[1px]">
      <div
        className="flex-1 cursor-pointer"
        aria-label="Close detail panel"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Parliamentary question details"
        className="drawer-enter relative w-full max-w-[760px] h-full bg-[#FBF9F5] border-l border-[#CFC6B8] flex flex-col overflow-hidden"
      >
        {/* Drawer Header */}
        <div className="px-7 pt-6 pb-4 bg-white border-b border-[#E2DBD0] shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#57534E] mb-2">
                <span className={`font-semibold ${houseColor}`}>{houseName}</span>
                <span aria-hidden="true">·</span>
                <span>{record.sessionLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">Q. {record.questionNumber}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{record.sittingDate}</span>
                {analysis && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-medium ${
                        analysis.contentCategory === 'data_rich'
                          ? 'text-[#1B4332]'
                          : analysis.contentCategory === 'mixed'
                            ? 'text-[#78350F]'
                            : 'text-[#57534E]'
                      }`}
                    >
                      {formatContentCategory(analysis.contentCategory)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#78716C]">
                      {formatAnalysisSource(analysis.analysisSource)}
                    </span>
                  </>
                )}
              </div>
              <h2 className="font-serif text-2xl font-semibold text-[#1C1917] leading-snug">
                {analysis?.suggestedHeadline || record.subject}
              </h2>
              <p className="mt-1.5 text-xs text-[#57534E]">
                {record.ministry}
                {record.askedBy.length > 0 && ` · Asked by ${record.askedBy.join(', ')}`}
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="p-2 text-[#57534E] hover:text-[#1C1917] transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            {/* Tabs */}
            <div className="flex items-center gap-5">
              {[
                { id: 'brief' as DrawerTab, label: 'Newsroom Brief' },
                {
                  id: 'tables' as DrawerTab,
                  label: `Tables (${analysis?.tableCount ?? 0})`,
                },
                { id: 'score' as DrawerTab, label: 'Score Breakdown' },
                { id: 'notes' as DrawerTab, label: 'My Notes' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`pb-2 -mb-[17px] text-xs font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                    activeTab === tab.id
                      ? 'text-[#1C1917] border-[#8B2E1E]'
                      : 'text-[#57534E] border-transparent hover:text-[#1C1917]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2.5 shrink-0 pb-1">
              <button
                type="button"
                disabled={savingNotes}
                onClick={() => void handleSave(!bookmarked)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                  bookmarked
                    ? 'bg-[#8B2E1E] text-white border-[#8B2E1E]'
                    : 'bg-white text-[#1C1917] border-[#CFC6B8] hover:border-[#8B2E1E] hover:text-[#8B2E1E]'
                }`}
              >
                <Bookmark className={`w-3.5 h-3.5 ${bookmarked ? 'fill-current' : ''}`} />
                {bookmarked ? 'Saved' : 'Save Story'}
              </button>
              {isSafeHttpsUrl(record.docUrl) && (
                <a
                  href={record.docUrl!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#57534E] hover:text-[#1C1917] hover:underline whitespace-nowrap"
                >
                  DOCX <ExternalLink className="w-3 h-3" />
                </a>
              )}
              <a
                href={officialUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#8B2E1E] hover:underline whitespace-nowrap"
              >
                Official PDF <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        </div>

        {/* Drawer Scroll Body */}
        <div className="flex-1 overflow-y-auto px-7 py-6">
          {/* Failed or pending notice */}
          {!analysis && (
            <div className="mb-6 bg-[#F4F0E8] border border-[#E2DBD0] p-5">
              <p className="text-sm font-medium text-[#1C1917]">
                {record.status === 'failed'
                  ? 'Document analysis did not complete'
                  : 'Document analysis is in progress or queued'}
              </p>
              {record.errorMessage && (
                <p className="mt-1 text-xs text-[#8B2E1E]">{record.errorMessage}</p>
              )}
              <button
                type="button"
                onClick={() => onRetryAnalyze(record)}
                className="mt-4 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#8B2E1E] text-white hover:bg-[#722416] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Analyze Now
              </button>
            </div>
          )}

          {/* TAB 1: Newsroom Brief */}
          {activeTab === 'brief' && (
            <div className="space-y-7 max-w-prose">
              {analysis && (
                <>
                  {/* Quick score ledger row */}
                  <div className="grid grid-cols-3 divide-x divide-[#E2DBD0] border-y border-[#E2DBD0] py-3 bg-white">
                    <div className="px-4 first:pl-3">
                      <p className="text-[11px] text-[#78716C]">Data Richness</p>
                      <p className="font-mono text-xl font-semibold tabular-nums text-[#1C1917]">
                        {analysis.compositeScore.toFixed(1)}
                        <span className="text-xs font-normal text-[#78716C]"> / 100</span>
                      </p>
                    </div>
                    <div className="px-4">
                      <p className="text-[11px] text-[#78716C]">Tables Found</p>
                      <p className="font-mono text-xl font-semibold tabular-nums text-[#78350F]">
                        {analysis.tableCount}
                        <span className="text-xs font-normal text-[#78716C]">
                          {' '}
                          ({analysis.totalTableRows} rows)
                        </span>
                      </p>
                    </div>
                    <div className="px-4">
                      <p className="text-[11px] text-[#78716C]">Numeric Figures</p>
                      <p className="font-mono text-xl font-semibold tabular-nums text-[#1B4332]">
                        {analysis.numericTokenCount.toLocaleString('en-IN')}
                      </p>
                    </div>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                        Ministry Reply Summary
                      </h3>
                      <button
                        type="button"
                        disabled={enhancingAi}
                        onClick={handleEnhance}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-[#CFC6B8] text-[#1C1917] hover:border-[#8B2E1E] hover:text-[#8B2E1E] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {enhancingAi
                          ? 'Generating AI Brief…'
                          : analysis.analysisSource === 'gemini_ai'
                            ? 'Refresh AI Brief'
                            : 'Enhance with AI Brief'}
                      </button>
                    </div>
                    {aiError && (
                      <div className="mb-3 bg-[#FDF2F0] border border-[#E6B8B0] px-3 py-2 text-xs text-[#8B2E1E]">
                        {aiError}
                      </div>
                    )}
                    <p className="text-[15px] text-[#1C1917] leading-relaxed">
                      {analysis.newsroomSummary}
                    </p>
                    {analysis.analysisSource !== 'gemini_ai' && (
                      <p className="mt-2 text-[11px] text-[#78716C]">
                        Extracted directly from the {formatAnalysisSource(analysis.analysisSource)} with zero AI quota used. Use &ldquo;Enhance with AI Brief&rdquo; for on-demand story angles (subject to Gemini Free Tier limits).
                      </p>
                    )}
                  </div>

                  {analysis.keyFigures.length > 0 && (
                    <div>
                      <h3 className="font-serif text-lg font-semibold text-[#1C1917] mb-3">
                        Key Figures Quoted
                      </h3>
                      <div className="divide-y divide-[#E2DBD0] border-y border-[#E2DBD0] bg-white">
                        {analysis.keyFigures.map((fig, idx) => (
                          <div
                            key={`${fig.label}-${idx}`}
                            className="py-3 px-4 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2"
                          >
                            <div>
                              <p className="text-sm font-medium text-[#1C1917]">{fig.label}</p>
                              {fig.context && (
                                <p className="text-xs text-[#78716C] mt-0.5">{fig.context}</p>
                              )}
                            </div>
                            <p className="font-mono text-sm font-semibold tabular-nums text-[#78350F] shrink-0">
                              {fig.value}
                              {fig.unit ? ` ${fig.unit}` : ''}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {analysis.storyAngles.length > 0 && (
                    <div>
                      <h3 className="font-serif text-lg font-semibold text-[#1C1917] mb-2.5">
                        Story Angles &amp; Infographic Ideas
                      </h3>
                      <ol className="space-y-2.5 text-sm text-[#1C1917] leading-relaxed list-decimal pl-5">
                        {analysis.storyAngles.map((angle, idx) => (
                          <li key={idx}>{angle}</li>
                        ))}
                      </ol>
                    </div>
                  )}

                  {analysis.dataGapsAndCaveats.length > 0 && (
                    <div className="bg-[#F4F0E8] border border-[#E2DBD0] p-4">
                      <h3 className="text-xs font-semibold text-[#8B2E1E] mb-2">
                        Data Gaps &amp; Reporting Caveats
                      </h3>
                      <ul className="space-y-1.5 text-xs text-[#57534E] leading-relaxed list-disc pl-4">
                        {analysis.dataGapsAndCaveats.map((gap, idx) => (
                          <li key={idx}>{gap}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}

              <div>
                <h3 className="font-serif text-base font-semibold text-[#1C1917] mb-1.5">
                  Original Question Subject
                </h3>
                <p className="text-sm text-[#57534E] leading-relaxed">{record.subject}</p>
                {analysis?.questionSummary && (
                  <p className="mt-2 text-sm text-[#57534E] leading-relaxed">
                    {analysis.questionSummary}
                  </p>
                )}
                {record.questionText && (
                  <p className="mt-3 text-xs text-[#78716C] whitespace-pre-line leading-relaxed border-t border-[#E2DBD0] pt-3">
                    {record.questionText}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Extracted Tables */}
          {activeTab === 'tables' && (
            <div className="space-y-7">
              {!analysis || analysis.extractedTables.length === 0 ? (
                <div className="py-12 text-center border border-[#E2DBD0] bg-white px-6">
                  <p className="font-serif text-lg text-[#1C1917]">No structured tables extracted</p>
                  <p className="mt-1 text-sm text-[#57534E]">
                    This ministerial reply appears to be prose-only. You can still inspect the
                    official PDF directly using the link above.
                  </p>
                </div>
              ) : (
                analysis.extractedTables.map((table, idx) => (
                  <div key={idx} className="bg-white border border-[#E2DBD0]">
                    <div className="px-4 py-3 border-b border-[#E2DBD0] flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#F4F0E8]">
                      <div>
                        <h3 className="text-sm font-semibold text-[#1C1917]">
                          {idx + 1}. {table.title}
                        </h3>
                        <p className="text-[11px] font-mono text-[#78716C] tabular-nums">
                          {table.rowCount} rows × {table.columnCount} columns
                          {table.unitNote ? ` · ${table.unitNote}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopyTsv(idx)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-[#CFC6B8] text-[#1C1917] hover:border-[#1C1917] whitespace-nowrap cursor-pointer"
                        >
                          {copiedTableIdx === idx ? (
                            <>
                              <Check className="w-3 h-3 text-[#1B4332]" /> Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" /> Copy TSV
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadTableCsv(table, record, idx)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[#1C1917] text-white hover:bg-[#3A3532] whitespace-nowrap cursor-pointer"
                        >
                          <Download className="w-3 h-3" /> Download CSV
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto max-h-[420px]">
                      <table className="w-full text-left border-collapse text-xs">
                        {table.headers.length > 0 && (
                          <thead className="sticky top-0 bg-[#FBF9F5] border-b border-[#CFC6B8]">
                            <tr>
                              {table.headers.map((header, hi) => (
                                <th
                                  key={hi}
                                  className="px-3 py-2 font-semibold text-[#1C1917] whitespace-nowrap border-r border-[#EFEAE1] last:border-r-0"
                                >
                                  {header}
                                </th>
                              ))}
                            </tr>
                          </thead>
                        )}
                        <tbody className="divide-y divide-[#EFEAE1]">
                          {table.rows.map((row, ri) => (
                            <tr key={ri} className="hover:bg-[#FBF9F5]">
                              {row.map((cell, ci) => {
                                const looksNumeric =
                                  /^[\s₹$€£,\d.\-+()%]+$/.test(cell) && /\d/.test(cell);
                                return (
                                  <td
                                    key={ci}
                                    className={`px-3 py-1.5 border-r border-[#EFEAE1] last:border-r-0 text-[#1C1917] ${
                                      looksNumeric
                                        ? 'font-mono tabular-nums text-right whitespace-nowrap'
                                        : 'min-w-[100px]'
                                    }`}
                                  >
                                    {cell}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 3: Score Breakdown */}
          {activeTab === 'score' && (
            <div className="space-y-6">
              {!analysis ? (
                <p className="text-sm text-[#57534E]">
                  Analyze this document first to view its deterministic ranking breakdown.
                </p>
              ) : (
                <>
                  <div className="bg-white border border-[#E2DBD0] p-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                    <div>
                      <p className="text-xs text-[#78716C]">Data Richness Score (7 Criteria)</p>
                      <p className="mt-1 font-mono text-4xl font-semibold tabular-nums text-[#1C1917]">
                        {analysis.compositeScore.toFixed(1)}
                        <span className="text-base font-normal text-[#78716C]"> / 100</span>
                      </p>
                      {analysis.researchNotes && (
                        <p className="mt-2 text-xs text-[#57534E] max-w-md">{analysis.researchNotes}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-5 text-xs font-mono tabular-nums">
                      <div>
                        <p className="text-[#78716C] font-sans">Data Period</p>
                        <p className="text-sm font-semibold text-[#1C1917]">
                          {analysis.dataPeriod || 'Not specified'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#78716C] font-sans">Outside-table stats</p>
                        <p className="text-sm font-semibold text-[#1B4332]">
                          {(analysis.outsideTableNumericCount || 0).toLocaleString('en-IN')}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#78716C] font-sans">Tables / Cells</p>
                        <p className="text-sm font-semibold text-[#78350F]">
                          {analysis.tableCount} / {analysis.totalTableCells.toLocaleString('en-IN')}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="divide-y divide-[#E2DBD0] border-y border-[#E2DBD0] bg-white">
                    {analysis.scoreBreakdown.map((item) => {
                      const pct = item.maxPoints > 0 ? (item.points / item.maxPoints) * 100 : 0;
                      const barColor =
                        item.category === 'tables'
                          ? 'bg-[#78350F]'
                          : item.category === 'journalism'
                            ? 'bg-[#8B2E1E]'
                            : item.category === 'years' || item.category === 'geography'
                              ? 'bg-[#1B4332]'
                              : 'bg-[#1C1917]';
                      return (
                        <div key={item.label} className="p-4">
                          <div className="flex items-baseline justify-between gap-4 mb-1">
                            <p className="text-sm font-medium text-[#1C1917]">{item.label}</p>
                            <p className="font-mono text-xs tabular-nums text-[#1C1917]">
                              {item.points.toFixed(1)} / {item.maxPoints} pts
                            </p>
                          </div>
                          <div className="h-1.5 w-full bg-[#EFEAE1] mb-1.5 overflow-hidden">
                            <div
                              className={`h-full ${barColor}`}
                              style={{ width: `${Math.min(100, pct)}%` }}
                            />
                          </div>
                          <p className="text-xs text-[#78716C]">{item.detail}</p>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 4: Journalist Notes */}
          {activeTab === 'notes' && (
            <div className="space-y-5 max-w-xl">
              {!isSignedIn && (
                <div className="bg-[#F4F0E8] border border-[#E2DBD0] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-xs text-[#57534E]">
                    Sign in with Google to persist bookmarks, story status, and notes across sessions.
                  </p>
                  <button
                    type="button"
                    onClick={onSignIn}
                    className="px-3 py-1.5 text-xs font-medium bg-[#8B2E1E] text-white hover:bg-[#722416] whitespace-nowrap cursor-pointer"
                  >
                    Sign In
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between border-b border-[#E2DBD0] pb-4">
                <div>
                  <p className="text-sm font-medium text-[#1C1917]">Bookmark this reply</p>
                  <p className="text-xs text-[#78716C]">
                    Keep it pinned in your Saved Notes desk.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBookmarked(!bookmarked)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
                    bookmarked
                      ? 'bg-[#8B2E1E] text-white border-[#8B2E1E]'
                      : 'bg-white text-[#1C1917] border-[#CFC6B8] hover:border-[#8B2E1E]'
                  }`}
                >
                  <Bookmark className={`w-3.5 h-3.5 ${bookmarked ? 'fill-current' : ''}`} />
                  {bookmarked ? 'Bookmarked' : 'Add Bookmark'}
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#57534E] mb-2">
                  Story status
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 bg-[#F4F0E8] border border-[#E2DBD0] p-0.5">
                  {STATUS_LABELS.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setStoryStatus(st.id)}
                      className={`py-2 px-2 text-xs font-medium transition-colors cursor-pointer ${
                        storyStatus === st.id
                          ? 'bg-white text-[#1C1917] shadow-xs'
                          : 'text-[#57534E] hover:text-[#1C1917]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="story-tags-input" className="block text-xs font-medium text-[#57534E] mb-1.5">
                  Beat tags (comma-separated, up to 8)
                </label>
                <input
                  id="story-tags-input"
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="railways, health, budget, kerala"
                  className="w-full bg-white border border-[#CFC6B8] px-3 py-2 text-sm text-[#1C1917] focus:outline-none focus:border-[#8B2E1E]"
                />
              </div>

              <div>
                <label htmlFor="story-angles-textarea" className="block text-xs font-medium text-[#57534E] mb-1.5">
                  Possible story angles (one per line, up to 10)
                </label>
                <textarea
                  id="story-angles-textarea"
                  rows={4}
                  value={storyAnglesInput}
                  onChange={(e) => setStoryAnglesInput(e.target.value)}
                  placeholder="Write your own possible headlines or angles, one per line…"
                  className="w-full bg-white border border-[#CFC6B8] p-3 text-sm text-[#1C1917] leading-relaxed focus:outline-none focus:border-[#8B2E1E]"
                />
              </div>

              <div>
                <label htmlFor="personal-notes-textarea" className="block text-xs font-medium text-[#57534E] mb-1.5">
                  Reporting notes &amp; follow-up questions
                </label>
                <textarea
                  id="personal-notes-textarea"
                  rows={7}
                  value={personalNotes}
                  onChange={(e) => setPersonalNotes(e.target.value)}
                  placeholder="Draft story leads, state comparisons to cross-check, RTI follow-ups, or quotes to verify…"
                  className="w-full bg-white border border-[#CFC6B8] p-3 text-sm text-[#1C1917] leading-relaxed focus:outline-none focus:border-[#8B2E1E]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={savingNotes || !isSignedIn}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#8B2E1E] text-white hover:bg-[#722416] transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  {savingNotes ? 'Saving…' : 'Save Notes'}
                </button>
                {saveMessage && (
                  <span
                    className={`text-xs font-medium ${
                      saveMessage.isError ? 'text-[#8B2E1E]' : 'text-[#1B4332]'
                    }`}
                  >
                    {saveMessage.text}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
