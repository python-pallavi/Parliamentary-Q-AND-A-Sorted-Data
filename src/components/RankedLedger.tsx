import {
  Bookmark,
  Download,
  FileText,
  RotateCcw,
  Search,
  Table as TableIcon,
} from 'lucide-react';
import { formatContentCategory } from '../lib/scoring.ts';
import type { QuestionRecord } from '../types/parliament.ts';
import type { CategoryFilter } from './SummaryBreakdownCard.tsx';

export type SortOption = 'score' | 'tables' | 'numbers' | 'date';

interface RankedLedgerProps {
  records: QuestionRecord[];
  allRecordsCount: number;
  selectedId: string | null;
  onSelectRecord: (record: QuestionRecord) => void;
  bookmarkedIds: Set<string>;
  onToggleBookmark: (record: QuestionRecord) => void;
  onRetryOne: (record: QuestionRecord) => void;

  searchQuery: string;
  onSearchChange: (q: string) => void;
  ministryFilter: string;
  onMinistryChange: (m: string) => void;
  availableMinistries: string[];
  categoryFilter: CategoryFilter;
  onCategoryFilterChange: (f: CategoryFilter) => void;
  tablesOnly: boolean;
  onTablesOnlyChange: (v: boolean) => void;
  bookmarkedOnly: boolean;
  onBookmarkedOnlyChange: (v: boolean) => void;
  sortBy: SortOption;
  onSortByChange: (s: SortOption) => void;

  onExportCsv: () => void;
  onExportMarkdown: () => void;
  onStartQuickRun: () => void;
  isRunning: boolean;
}

function formatQuestionType(type: string): string {
  if (type === 'STARRED') return 'Starred';
  if (type === 'UNSTARRED') return 'Unstarred';
  if (type === 'SHORT_NOTICE') return 'Short Notice';
  return 'Other';
}

function categoryColor(cat: string): string {
  if (cat === 'data_rich') return 'text-[#78350F] font-semibold';
  if (cat === 'mixed') return 'text-[#1B4332] font-medium';
  return 'text-[#57534E]';
}

export function RankedLedger({
  records,
  allRecordsCount,
  selectedId,
  onSelectRecord,
  bookmarkedIds,
  onToggleBookmark,
  onRetryOne,
  searchQuery,
  onSearchChange,
  ministryFilter,
  onMinistryChange,
  availableMinistries,
  categoryFilter,
  onCategoryFilterChange,
  tablesOnly,
  onTablesOnlyChange,
  bookmarkedOnly,
  onBookmarkedOnlyChange,
  sortBy,
  onSortByChange,
  onExportCsv,
  onExportMarkdown,
  onStartQuickRun,
  isRunning,
}: RankedLedgerProps) {
  return (
    <section className="max-w-[1380px] mx-auto px-6 py-8">
      {/* Toolbar */}
      <div className="flex flex-col gap-4 pb-5 border-b border-[#E2DBD0]">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search subject, ministry, MP, figure…"
                className="w-full bg-white border border-[#CFC6B8] pl-9 pr-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] focus:outline-none focus:border-[#8B2E1E]"
              />
            </div>

            <select
              aria-label="Filter by ministry"
              value={ministryFilter}
              onChange={(e) => onMinistryChange(e.target.value)}
              className="bg-white border border-[#CFC6B8] px-3 py-2 text-xs text-[#1C1917] max-w-[220px] focus:outline-none focus:border-[#8B2E1E]"
            >
              <option value="">All ministries</option>
              {availableMinistries.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => onTablesOnlyChange(!tablesOnly)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                tablesOnly
                  ? 'bg-[#1C1917] text-white border-[#1C1917]'
                  : 'bg-white text-[#57534E] border-[#CFC6B8] hover:text-[#1C1917]'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" />
              Has Tables
            </button>

            <button
              type="button"
              onClick={() => onBookmarkedOnlyChange(!bookmarkedOnly)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                bookmarkedOnly
                  ? 'bg-[#8B2E1E] text-white border-[#8B2E1E]'
                  : 'bg-white text-[#57534E] border-[#CFC6B8] hover:text-[#1C1917]'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" />
              Bookmarked
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="flex items-center gap-2 text-xs text-[#57534E]">
              <span>Sort by</span>
              <select
                aria-label="Sort results"
                value={sortBy}
                onChange={(e) => onSortByChange(e.target.value as SortOption)}
                className="bg-white border border-[#CFC6B8] px-2.5 py-2 text-xs text-[#1C1917] focus:outline-none focus:border-[#8B2E1E]"
              >
                <option value="score">Data Richness Score</option>
                <option value="tables">Tables Found</option>
                <option value="numbers">Numeric Density</option>
                <option value="date">Sitting Date</option>
              </select>
            </div>

            <button
              type="button"
              disabled={records.length === 0}
              onClick={onExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white text-[#1C1917] border border-[#CFC6B8] hover:border-[#1C1917] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              Sheet CSV
            </button>

            <button
              type="button"
              disabled={records.length === 0}
              onClick={onExportMarkdown}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white text-[#1C1917] border border-[#CFC6B8] hover:border-[#1C1917] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40"
            >
              <FileText className="w-3.5 h-3.5" />
              Markdown
            </button>
          </div>
        </div>

        {/* Category segmented filter tabs */}
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'ALL', label: 'All documents' },
              { id: 'data_rich', label: 'Data-rich' },
              { id: 'mixed', label: 'Mixed' },
              { id: 'theory_heavy', label: 'Theory-heavy' },
              { id: 'FAILED', label: 'Failed' },
            ] as Array<{ id: CategoryFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onCategoryFilterChange(tab.id)}
              className={`px-3 py-1 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                categoryFilter === tab.id
                  ? 'text-[#1C1917] border-[#8B2E1E]'
                  : 'text-[#57534E] border-transparent hover:text-[#1C1917]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Empty state before first research run */}
      {allRecordsCount === 0 && !isRunning && (
        <div className="py-20 text-center border-b border-[#E2DBD0]">
          <h2 className="font-serif text-2xl font-medium text-[#1C1917]">
            Ready to inspect Lok Sabha and Rajya Sabha replies
          </h2>
          <p className="mt-2.5 text-sm text-[#57534E] max-w-xl mx-auto leading-relaxed">
            Choose <strong>Complete Session</strong> or <strong>Select Date</strong> above, pick
            Lok Sabha, Rajya Sabha, or Both Houses, and click Start Research. Every official DOCX
            and PDF document is downloaded and analyzed live from sansad.in.
          </p>
          <button
            type="button"
            onClick={onStartQuickRun}
            className="mt-6 px-5 py-2.5 text-sm font-medium bg-[#8B2E1E] text-white hover:bg-[#722416] transition-colors cursor-pointer"
          >
            Start Research
          </button>
        </div>
      )}

      {/* Loading skeleton rows when indexing */}
      {allRecordsCount === 0 && isRunning && (
        <div className="divide-y divide-[#E2DBD0] border-b border-[#E2DBD0]">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="py-5 grid grid-cols-12 gap-4 animate-pulse">
              <div className="col-span-1 h-5 bg-[#EFEAE1]" />
              <div className="col-span-7 space-y-2">
                <div className="h-4 w-3/4 bg-[#EFEAE1]" />
                <div className="h-3 w-1/2 bg-[#F4F0E8]" />
              </div>
              <div className="col-span-2 h-5 bg-[#EFEAE1]" />
              <div className="col-span-2 h-5 bg-[#F4F0E8]" />
            </div>
          ))}
        </div>
      )}

      {/* Filtered empty state */}
      {allRecordsCount > 0 && records.length === 0 && (
        <div className="py-16 text-center border-b border-[#E2DBD0]">
          <p className="font-serif text-xl text-[#1C1917]">No questions match your current filters</p>
          <p className="mt-1.5 text-sm text-[#57534E]">
            Clear your search, switch categories, or reset filters.
          </p>
          <button
            type="button"
            onClick={() => {
              onSearchChange('');
              onMinistryChange('');
              onCategoryFilterChange('ALL');
              onTablesOnlyChange(false);
              onBookmarkedOnlyChange(false);
            }}
            className="mt-4 px-4 py-2 text-xs font-medium bg-white border border-[#CFC6B8] text-[#1C1917] hover:border-[#1C1917] cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      )}

      {/* Ranked Table */}
      {records.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#CFC6B8] text-xs font-medium text-[#57534E]">
                <th className="py-3 pr-3 w-12 font-normal">Rank</th>
                <th className="py-3 px-3 font-normal">Question &amp; Lead</th>
                <th className="py-3 px-3 w-28 font-normal">Category</th>
                <th className="py-3 px-3 w-20 text-right font-normal">Tables</th>
                <th className="py-3 px-3 w-24 text-right font-normal">Rows</th>
                <th className="py-3 px-3 w-36 font-normal">Status</th>
                <th className="py-3 pl-3 w-12 text-right font-normal">Save</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2DBD0]">
              {records.map((record, index) => {
                const isSelected = selectedId === record.id;
                const isBookmarked = bookmarkedIds.has(record.id);
                const analysis = record.analysis;
                const houseName = record.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha';
                const houseColor = record.house === 'LS' ? 'text-[#8B2E1E]' : 'text-[#1B4332]';

                return (
                  <tr
                    key={record.id}
                    onClick={() => onSelectRecord(record)}
                    className={`group cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#F4F0E8]' : 'hover:bg-[#F4F0E8]/60'
                    }`}
                  >
                    <td className="py-4 pr-3 align-top font-mono text-sm tabular-nums text-[#78716C]">
                      {String(index + 1).padStart(2, '0')}
                    </td>

                    <td className="py-4 px-3 align-top max-w-2xl">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#57534E] mb-1">
                        <span className={`font-medium ${houseColor}`}>{houseName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">Q. {record.questionNumber}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatQuestionType(record.questionType)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{record.sittingDate}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate max-w-[260px]">{record.ministry}</span>
                      </div>

                      <div className="text-[15px] font-medium text-[#1C1917] leading-snug group-hover:text-[#8B2E1E] transition-colors">
                        {analysis?.suggestedHeadline || record.subject}
                      </div>

                      {record.status === 'failed' && record.errorMessage && (
                        <div className="mt-1 text-xs text-[#8B2E1E] line-clamp-1">
                          Reason: {record.errorMessage}
                        </div>
                      )}
                    </td>

                    <td className="py-4 px-3 align-top text-xs">
                      {analysis ? (
                        <span className={categoryColor(analysis.contentCategory)}>
                          {formatContentCategory(analysis.contentCategory)}
                        </span>
                      ) : (
                        <span className="text-[#78716C]">—</span>
                      )}
                    </td>

                    <td className="py-4 px-3 align-top text-right font-mono text-sm tabular-nums text-[#1C1917]">
                      {analysis ? (
                        <span className={analysis.tableCount > 0 ? 'font-semibold text-[#78350F]' : 'text-[#78716C]'}>
                          {analysis.tableCount}
                        </span>
                      ) : (
                        <span className="text-[#78716C]">—</span>
                      )}
                    </td>

                    <td className="py-4 px-3 align-top text-right font-mono text-sm tabular-nums text-[#1C1917]">
                      {analysis ? analysis.totalTableRows.toLocaleString('en-IN') : '—'}
                    </td>

                    <td className="py-4 px-3 align-top text-xs">
                      {record.status === 'analyzed' && (
                        <span className="text-[#1B4332] font-medium">
                          {analysis?.analysisSource === 'local_docx'
                            ? 'Analysed (DOCX)'
                            : analysis?.analysisSource === 'gemini_ai'
                              ? 'AI Enhanced'
                              : 'Analysed (PDF)'}
                        </span>
                      )}
                      {record.status === 'fetching' && (
                        <span className="text-[#78350F]">Downloading</span>
                      )}
                      {record.status === 'analyzing' && (
                        <span className="text-[#78350F]">Reading</span>
                      )}
                      {record.status === 'indexed' && (
                        <span className="text-[#78716C]">Queued</span>
                      )}
                      {record.status === 'failed' && (
                        <div className="flex flex-col items-start gap-1">
                          <span className="text-[#8B2E1E]">
                            {record.failureCategory || 'Failed'}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRetryOne(record);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] text-[#57534E] underline hover:text-[#1C1917] cursor-pointer"
                          >
                            <RotateCcw className="w-2.5 h-2.5" /> Retry
                          </button>
                        </div>
                      )}
                    </td>

                    <td className="py-4 pl-3 align-top text-right">
                      <button
                        type="button"
                        aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark story'}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleBookmark(record);
                        }}
                        className={`p-1.5 transition-colors cursor-pointer ${
                          isBookmarked
                            ? 'text-[#8B2E1E]'
                            : 'text-[#A8A29E] hover:text-[#1C1917]'
                        }`}
                      >
                        <Bookmark className={`w-4 h-4 ${isBookmarked ? 'fill-current' : ''}`} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="pt-3 text-[11px] text-[#78716C] flex flex-wrap items-center justify-between gap-2">
            <span>
              Showing {records.length} of {allRecordsCount} collected questions · Click any row to
              inspect extracted tables and enhance with an AI brief.
            </span>
            <span>
              Downloaded sheets omit Composite Score, Table Score, Numeric Score, Numeric Figures,
              Percentages, and Currency Mentions.
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
