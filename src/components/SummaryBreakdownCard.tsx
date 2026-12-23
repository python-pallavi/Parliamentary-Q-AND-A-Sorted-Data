import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Download, FileSpreadsheet, RotateCcw } from 'lucide-react';
import type { ContentCategory, QuestionRecord } from '../types/parliament.ts';

export type CategoryFilter = 'ALL' | ContentCategory | 'FAILED';

interface SummaryBreakdownCardProps {
  title: string;
  subtitle?: string;
  records: QuestionRecord[];
  activeCategoryFilter: CategoryFilter;
  onSelectCategoryFilter: (filter: CategoryFilter) => void;
  onExportExcel: () => void;
  onExportSheetsCsv: () => void;
  onCopySheetsTsv: () => Promise<boolean>;
  onRetryFailed: () => void;
  isRunning: boolean;
}

export function SummaryBreakdownCard({
  title,
  subtitle,
  records,
  activeCategoryFilter,
  onSelectCategoryFilter,
  onExportExcel,
  onExportSheetsCsv,
  onCopySheetsTsv,
  onRetryFailed,
  isRunning,
}: SummaryBreakdownCardProps) {
  const [showFailures, setShowFailures] = useState(false);
  const [copiedSheets, setCopiedSheets] = useState(false);

  if (records.length === 0) return null;

  const totalCollected = records.length;
  const totalDownloaded = records.filter((r) => r.downloaded || Boolean(r.analysis?.pdfBytes)).length;
  const analyzed = records.filter((r) => r.status === 'analyzed' && Boolean(r.analysis));
  const dataRich = analyzed.filter((r) => r.analysis?.contentCategory === 'data_rich').length;
  const mixed = analyzed.filter((r) => r.analysis?.contentCategory === 'mixed').length;
  const theoryHeavy = analyzed.filter((r) => r.analysis?.contentCategory === 'theory_heavy').length;
  const failedRecords = records.filter((r) => r.status === 'failed');
  const failedCount = failedRecords.length;

  // Group real failure reasons for clear root-cause visibility
  const failureGroups = new Map<string, { count: number; samples: string[] }>();
  for (const fr of failedRecords) {
    const key = fr.failureCategory || fr.errorMessage || 'Unknown fetch error';
    const curr = failureGroups.get(key) || { count: 0, samples: [] };
    curr.count += 1;
    if (curr.samples.length < 2) {
      curr.samples.push(`${fr.house} Q.${fr.questionNumber}: ${fr.errorMessage || key}`);
    }
    failureGroups.set(key, curr);
  }
  const sortedFailureGroups = Array.from(failureGroups.entries()).sort(
    (a, b) => b[1].count - a[1].count,
  );

  const handleCopy = async () => {
    const ok = await onCopySheetsTsv();
    if (ok) {
      setCopiedSheets(true);
      setTimeout(() => setCopiedSheets(false), 2000);
    }
  };

  const metrics: Array<{
    id: CategoryFilter;
    label: string;
    value: number;
    tone: string;
    clickable: boolean;
  }> = [
    { id: 'ALL', label: 'Total questions collected', value: totalCollected, tone: 'text-[#1C1917]', clickable: true },
    { id: 'ALL', label: 'Documents downloaded', value: totalDownloaded, tone: 'text-[#1C1917]', clickable: false },
    { id: 'ALL', label: 'Successfully analysed', value: analyzed.length, tone: 'text-[#1B4332]', clickable: false },
    { id: 'data_rich', label: 'Data-rich documents', value: dataRich, tone: 'text-[#78350F]', clickable: true },
    { id: 'mixed', label: 'Mixed documents', value: mixed, tone: 'text-[#1B4332]', clickable: true },
    { id: 'theory_heavy', label: 'Theory-heavy documents', value: theoryHeavy, tone: 'text-[#57534E]', clickable: true },
    { id: 'FAILED', label: 'Failed documents', value: failedCount, tone: failedCount > 0 ? 'text-[#8B2E1E]' : 'text-[#78716C]', clickable: failedCount > 0 },
  ];

  return (
    <section className="border-b border-[#E2DBD0] bg-white">
      <div className="max-w-[1380px] mx-auto px-6 py-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[#EFEAE1]">
          <div>
            <h2 className="font-serif text-xl font-semibold text-[#1C1917]">{title}</h2>
            <p className="mt-0.5 text-xs text-[#57534E]">
              {subtitle ? `${subtitle} · ` : ''}
              <span className="font-mono tabular-nums">
                {dataRich} + {mixed} + {theoryHeavy} = {analyzed.length} analysed
              </span>
              {failedCount > 0 && ` · ${failedCount} failed (counted separately)`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-[#CFC6B8] text-[#1C1917] hover:border-[#1C1917] transition-colors whitespace-nowrap cursor-pointer"
            >
              {copiedSheets ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#1B4332]" /> Copied for Sheets
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" /> Copy for Google Sheets
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-[#CFC6B8] text-[#1C1917] hover:border-[#1B4332] hover:text-[#1B4332] transition-colors whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Download Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={onExportSheetsCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1B4332] text-white hover:bg-[#143326] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export to Google Sheets (.csv)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 divide-y sm:divide-y-0 sm:divide-x divide-[#EFEAE1] pt-3">
          {metrics.map((m) => {
            const isActive = m.clickable && activeCategoryFilter === m.id && m.id !== 'ALL';
            return (
              <div
                key={m.label}
                onClick={() => m.clickable && onSelectCategoryFilter(m.id)}
                className={`py-2 px-3 first:pl-0 last:pr-0 ${
                  m.clickable ? 'cursor-pointer hover:bg-[#FBF9F5]' : ''
                } ${isActive ? 'bg-[#F4F0E8]' : ''}`}
              >
                <p className="text-[11px] text-[#78716C] leading-snug">{m.label}</p>
                <p className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${m.tone}`}>
                  {m.value.toLocaleString('en-IN')}
                </p>
              </div>
            );
          })}
        </div>

        {/* Exact failure breakdown */}
        {failedCount > 0 && (
          <div className="mt-4 pt-3 border-t border-[#EFEAE1]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowFailures(!showFailures)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8B2E1E] hover:underline cursor-pointer"
              >
                {showFailures ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
                Why {failedCount} document{failedCount === 1 ? '' : 's'} failed (show reasons)
              </button>
              {!isRunning && (
                <button
                  type="button"
                  onClick={onRetryFailed}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1C1917] underline hover:text-[#8B2E1E] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Retry failed documents
                </button>
              )}
            </div>

            {showFailures && (
              <div className="mt-3 bg-[#F4F0E8] border border-[#E2DBD0] divide-y divide-[#E2DBD0]">
                {sortedFailureGroups.map(([category, info]) => (
                  <div key={category} className="px-4 py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-4">
                      <span className="font-semibold text-[#1C1917]">{category}</span>
                      <span className="font-mono tabular-nums text-[#8B2E1E]">
                        {info.count} document{info.count === 1 ? '' : 's'}
                      </span>
                    </div>
                    <p className="mt-1 text-[#57534E] font-mono text-[11px] truncate">
                      {info.samples.join(' · ')}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
