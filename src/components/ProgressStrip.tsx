import { BookmarkPlus, RotateCcw } from 'lucide-react';
import type { ResearchProgress } from '../types/parliament.ts';

interface ProgressStripProps {
  progress: ResearchProgress;
  warnings: string[];
  onRetryFailed: () => void;
  onSaveSnapshot: () => void;
  snapshotBusy: boolean;
  canSaveSnapshot: boolean;
}

export function ProgressStrip({
  progress,
  warnings,
  onRetryFailed,
  onSaveSnapshot,
  snapshotBusy,
  canSaveSnapshot,
}: ProgressStripProps) {
  if (progress.phase === 'idle' && warnings.length === 0) return null;

  const isWorking =
    progress.phase === 'discovering' ||
    progress.phase === 'indexing' ||
    progress.phase === 'analyzing';

  const total = Math.max(progress.queuedCount, progress.totalIndexed, 1);
  const done = progress.analyzedCount + progress.failedCount;
  const percent =
    progress.phase === 'complete'
      ? 100
      : progress.phase === 'indexing' || progress.phase === 'discovering'
        ? 10
        : Math.min(99, Math.round((done / total) * 100));

  return (
    <section className="border-b border-[#E2DBD0] bg-[#F4F0E8]">
      <div className="max-w-[1380px] mx-auto px-6 py-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#1C1917]">
              <span className="font-semibold">
                {progress.phase === 'discovering' && 'Matching session'}
                {progress.phase === 'indexing' && 'Collecting question list'}
                {progress.phase === 'analyzing' && 'Downloading & analyzing documents'}
                {progress.phase === 'complete' && 'Research run complete'}
                {progress.phase === 'stopped' && 'Research run paused'}
                {progress.phase === 'error' && 'Research error'}
              </span>
              <span aria-hidden="true" className="text-[#A8A29E]">·</span>
              <span className="text-[#57534E] truncate">
                {progress.activeLabel || progress.message}
              </span>
            </div>
            {progress.error && (
              <p className="mt-1 text-xs text-[#8B2E1E]">{progress.error}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4 shrink-0">
            <div className="text-xs font-mono tabular-nums text-[#57534E]">
              {progress.downloadedCount} downloaded · {progress.analyzedCount}/{progress.totalIndexed || 0} analysed
              {progress.failedCount > 0 && (
                <span className="text-[#8B2E1E]"> · {progress.failedCount} failed</span>
              )}
            </div>

            {progress.failedCount > 0 && !isWorking && (
              <button
                type="button"
                onClick={onRetryFailed}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1C1917] bg-white border border-[#CFC6B8] hover:border-[#1C1917] transition-colors whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Retry Failed
              </button>
            )}

            {canSaveSnapshot && !isWorking && (
              <button
                type="button"
                onClick={onSaveSnapshot}
                disabled={snapshotBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1C1917] bg-white border border-[#CFC6B8] hover:border-[#8B2E1E] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                {snapshotBusy ? 'Saving…' : 'Save Snapshot'}
              </button>
            )}
          </div>
        </div>

        {/* Hairline progress meter */}
        <div className="mt-3 h-1 w-full bg-[#E2DBD0] overflow-hidden">
          <div
            className={`h-full transition-transform duration-300 origin-left ${
              progress.phase === 'error' ? 'bg-[#8B2E1E]' : 'bg-[#1B4332]'
            }`}
            style={{ transform: `scaleX(${Math.max(0.02, percent / 100)})` }}
          />
        </div>

        {warnings.length > 0 && (
          <p className="mt-2.5 text-xs text-[#8B2E1E]">
            Source notices: {warnings.join(' · ')}
          </p>
        )}
      </div>
    </section>
  );
}
