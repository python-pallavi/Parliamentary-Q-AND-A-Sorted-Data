import {
  Bookmark,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  RotateCcw,
  Search,
  Table as TableIcon,
} from 'lucide-react';
import { formatContentCategory } from '../lib/scoring.ts';
import type { QuestionRecord } from '../types/parliament.ts';
import type { CategoryFilter } from './SummaryBreakdownCard.tsx';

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

  onExportExcel: () => void;
  onExportCsv: () => void;
  onExportMarkdown: () => void;
  onStartQuickRun: () => void;
  isRunning: boolean;
}

function formatQuestionTypeShort(type: string): string {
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

function getSafeHttpsUrl(record: QuestionRecord): string | null {
  const candidate = record.pdfUrl || record.docUrl || record.portalUrl || '';
  try {
    const u = new URL(candidate);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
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
  onExportExcel,
  onExportCsv,
  onExportMarkdown,
  onStartQuickRun,
  isRunning,
}: RankedLedgerProps) {
  return (
    <section className="max-w-[1460px] mx-auto px-6 py-8">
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
                placeholder="Search subject, ministry, notes, MP…"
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

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="text-xs text-[#57534E] pr-2">
              Sorted by <strong className="text-[#1C1917] font-medium">Data Richness Score</strong>{' '}
              (Highest → Lowest)
            </span>

            <button
              type="button"
              disabled={records.length === 0}
              onClick={onExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#1B4332] text-white hover:bg-[#143326] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel (.xlsx)
            </button>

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

        {/* Category segmented filter tabs — filter only, never alters ranking order */}
        <div className="flex flex-wrap items-center justify-between gap-2">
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
          <span className="text-[11px] text-[#78716C]">
            Data-rich, Mixed, and Theory-heavy are ranked together strictly by Data Richness Score.
          </span>
        </div>
      </div>

      {/* Empty state before first research run */}
      {allRecordsCount === 0 && !isRunning && (
        <div className="py-20 text-center border-b border-[#E2DBD0]">
          <h2 className="font-serif text-2xl font-medium text-[#1C1917]">
            Ready to rank Lok Sabha and Rajya Sabha replies
          </h2>
          <p className="mt-2.5 text-sm text-[#57534E] max-w-xl mx-auto leading-relaxed">
            Choose <strong>Complete Session</strong> or <strong>Select Date</strong> above, pick
            Lok Sabha, Rajya Sabha, or Both Houses, and click Start Research. Every document is
            scored out of 100 across tables, prose statistics, multi-year series, geography,
            category comparisons, financial info, and journalism potential.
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

      {/* Exact 12-Column Ranked Results Table */}
      {records.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[1260px]">
            <thead>
              <tr className="border-b border-[#CFC6B8] text-[11px] font-semibold uppercase tracking-wide text-[#57534E] bg-[#F4F0E8]/60">
                <th className="py-3 pl-2 pr-2 w-14">Rank</th>
                <th className="py-3 px-2.5 w-28">Question Number</th>
                <th className="py-3 px-2.5 w-44">Ministry</th>
                <th className="py-3 px-2.5 min-w-[240px]">Subject</th>
                <th className="py-3 px-2.5 w-28">Data Classification</th>
                <th className="py-3 px-2 w-20 text-right">Tables Found</th>
                <th className="py-3 px-2 w-20 text-right">Total Table Rows</th>
                <th className="py-3 px-2 w-20 text-right">Total Table Cells</th>
                <th className="py-3 px-2.5 w-24 text-right">Data Richness Score</th>
                <th className="py-3 px-2.5 w-32">Data Period</th>
                <th className="py-3 px-2.5 min-w-[220px]">Research Notes</th>
                <th className="py-3 pl-2.5 pr-2 w-28 text-right">Document Link</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2DBD0] bg-white">
              {records.map((record, index) => {
                const isSelected = selectedId === record.id;
                const isBookmarked = bookmarkedIds.has(record.id);
                const analysis = record.analysis;
                const houseColor = record.house === 'LS' ? 'text-[#8B2E1E]' : 'text-[#1B4332]';
                const docUrl = getSafeHttpsUrl(record);
                const score = analysis?.compositeScore ?? null;
                const scoreColor =
                  score === null
                    ? 'text-[#78716C]'
                    : score >= 65
                      ? 'text-[#1B4332]'
                      : score >= 40
                        ? 'text-[#78350F]'
                        : 'text-[#57534E]';

                return (
                  <tr
                    key={record.id}
                    onClick={() => onSelectRecord(record)}
                    className={`group cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#F4F0E8]' : 'hover:bg-[#FBF9F5]'
                    }`}
                  >
                    {/* 1. Rank (+ clearly visible Save / Bookmark button) */}
                    <td className="py-3.5 pl-2 pr-2 align-top whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-sm font-semibold tabular-nums text-[#1C1917] w-5">
                          {index + 1}
                        </span>
                        <button
                          type="button"
                          title={isBookmarked ? 'Saved to Saved Notes (click to remove)' : 'Save Story / Bookmark'}
                          aria-label={isBookmarked ? 'Remove bookmark' : 'Save story'}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleBookmark(record);
                          }}
                          className={`p-1 rounded-xs border transition-colors cursor-pointer ${
                            isBookmarked
                              ? 'bg-[#8B2E1E] border-[#8B2E1E] text-white'
                              : 'bg-white border-[#D6CEC2] text-[#57534E] hover:border-[#8B2E1E] hover:text-[#8B2E1E]'
                          }`}
                        >
                          <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
                        </button>
                      </div>
                    </td>

                    {/* 2. Question Number */}
                    <td className="py-3.5 px-2.5 align-top text-xs whitespace-nowrap">
                      <div className={`font-semibold ${houseColor}`}>
                        {record.house} Q.{record.questionNumber}
                      </div>
                      <div className="text-[11px] text-[#78716C]">
                        {formatQuestionTypeShort(record.questionType)}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-[#78716C]">
                        {record.sittingDate}
                      </div>
                    </td>

                    {/* 3. Ministry */}
                    <td className="py-3.5 px-2.5 align-top text-xs text-[#1C1917] leading-snug">
                      {record.ministry}
                    </td>

                    {/* 4. Subject */}
                    <td className="py-3.5 px-2.5 align-top">
                      <div className="text-[13px] font-medium text-[#1C1917] leading-snug group-hover:text-[#8B2E1E] transition-colors">
                        {record.subject}
                      </div>
                      {analysis && analysis.outsideTableNumericCount > 0 && analysis.tableCount === 0 && (
                        <div className="mt-1 text-[11px] text-[#1B4332]">
                          {analysis.outsideTableNumericCount} statistical figures in prose
                        </div>
                      )}
                      {record.status === 'failed' && record.errorMessage && (
                        <div className="mt-1 text-[11px] text-[#8B2E1E] line-clamp-2">
                          {record.errorMessage}
                        </div>
                      )}
                    </td>

                    {/* 5. Data Classification */}
                    <td className="py-3.5 px-2.5 align-top text-xs whitespace-nowrap">
                      {analysis ? (
                        <span className={categoryColor(analysis.contentCategory)}>
                          {formatContentCategory(analysis.contentCategory)}
                        </span>
                      ) : record.status === 'failed' ? (
                        <div className="flex flex-col items-start gap-1">
                          <span className="text-[#8B2E1E] font-medium">Failed</span>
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
                      ) : record.status === 'fetching' ? (
                        <span className="text-[#78350F]">Downloading</span>
                      ) : record.status === 'analyzing' ? (
                        <span className="text-[#78350F]">Reading</span>
                      ) : (
                        <span className="text-[#78716C]">Queued</span>
                      )}
                    </td>

                    {/* 6. Tables Found */}
                    <td className="py-3.5 px-2 align-top text-right font-mono text-sm tabular-nums">
                      {analysis ? (
                        <span
                          className={
                            analysis.tableCount > 0 ? 'font-semibold text-[#78350F]' : 'text-[#78716C]'
                          }
                        >
                          {analysis.tableCount}
                        </span>
                      ) : (
                        <span className="text-[#A8A29E]">—</span>
                      )}
                    </td>

                    {/* 7. Total Table Rows */}
                    <td className="py-3.5 px-2 align-top text-right font-mono text-sm tabular-nums text-[#1C1917]">
                      {analysis ? analysis.totalTableRows.toLocaleString('en-IN') : '—'}
                    </td>

                    {/* 8. Total Table Cells */}
                    <td className="py-3.5 px-2 align-top text-right font-mono text-sm tabular-nums text-[#57534E]">
                      {analysis ? analysis.totalTableCells.toLocaleString('en-IN') : '—'}
                    </td>

                    {/* 9. Data Richness Score */}
                    <td className="py-3.5 px-2.5 align-top text-right whitespace-nowrap">
                      {score !== null ? (
                        <div className="inline-flex flex-col items-end">
                          <span className={`font-mono text-base font-bold tabular-nums ${scoreColor}`}>
                            {score.toFixed(1)}
                          </span>
                          <span className="text-[10px] font-mono text-[#78716C]">/ 100</span>
                        </div>
                      ) : (
                        <span className="text-[#A8A29E] font-mono">—</span>
                      )}
                    </td>

                    {/* 10. Data Period */}
                    <td className="py-3.5 px-2.5 align-top text-xs font-mono text-[#1C1917] leading-snug">
                      {analysis ? analysis.dataPeriod || 'Not specified' : '—'}
                    </td>

                    {/* 11. Research Notes */}
                    <td className="py-3.5 px-2.5 align-top text-xs text-[#57534E] leading-snug">
                      {analysis
                        ? analysis.researchNotes || analysis.newsroomSummary.slice(0, 120)
                        : record.failureCategory || '—'}
                    </td>

                    {/* 12. Document Link */}
                    <td className="py-3.5 pl-2.5 pr-2 align-top text-right whitespace-nowrap">
                      {docUrl ? (
                        <a
                          href={docUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#8B2E1E] hover:underline"
                        >
                          {record.pdfUrl ? 'Open PDF' : record.docUrl ? 'Open DOCX' : 'Portal'}{' '}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-xs text-[#A8A29E]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="pt-3 text-[11px] text-[#78716C] flex flex-wrap items-center justify-between gap-2">
            <span>
              Showing {records.length} of {allRecordsCount} collected questions · Strictly ranked in
              descending order of Data Richness Score (Rank 1 = highest).
            </span>
            <span>Click any row to inspect all 7 score criteria, extracted tables, and notes.</span>
          </div>
        </div>
      )}
    </section>
  );
}
