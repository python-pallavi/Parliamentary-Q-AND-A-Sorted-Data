import { ExternalLink, Trash2 } from 'lucide-react';
import type { ResearchSnapshot } from '../types/parliament.ts';

interface SessionsViewProps {
  isSignedIn: boolean;
  onSignIn: () => void;
  snapshots: ResearchSnapshot[];
  loading: boolean;
  onDeleteSnapshot: (snapshotId: string) => Promise<void>;
}

export function SessionsView({
  isSignedIn,
  onSignIn,
  snapshots,
  loading,
  onDeleteSnapshot,
}: SessionsViewProps) {
  if (!isSignedIn) {
    return (
      <section className="max-w-[1380px] mx-auto px-6 py-20 text-center">
        <h2 className="font-serif text-3xl font-semibold text-[#1C1917]">
          Saved Session Snapshots
        </h2>
        <p className="mt-3 text-sm text-[#57534E] max-w-lg mx-auto leading-relaxed">
          Sign in with Google to archive completed research runs and keep a ranked record of the
          strongest data replies from each Parliament session.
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

  return (
    <section className="max-w-[1380px] mx-auto px-6 py-10">
      <div className="pb-6 border-b border-[#E2DBD0]">
        <h2 className="font-serif text-3xl font-semibold text-[#1C1917]">
          Saved Session Snapshots
        </h2>
        <p className="mt-1.5 text-sm text-[#57534E]">
          Archived leaderboards from your previous Lok Sabha and Rajya Sabha research sweeps.
        </p>
      </div>

      {loading ? (
        <div className="py-16 text-center text-sm text-[#78716C]">Loading snapshots…</div>
      ) : snapshots.length === 0 ? (
        <div className="py-16 text-center border-b border-[#E2DBD0]">
          <p className="font-serif text-xl text-[#1C1917]">No session snapshots saved yet</p>
          <p className="mt-1.5 text-sm text-[#57534E]">
            After running a sweep on the Research Desk, click Save Snapshot in the progress bar to
            archive its top-ranked replies.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[#E2DBD0] border-b border-[#E2DBD0]">
          {snapshots.map((snap) => (
            <div key={snap.id} className="py-6">
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 mb-4">
                <div>
                  <h3 className="font-serif text-xl font-semibold text-[#1C1917]">{snap.label}</h3>
                  <p className="mt-1 text-xs text-[#57534E]">
                    {snap.sessionSummary}
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">
                      {snap.totalAnalyzed}/{snap.totalCollected} analyzed · {snap.totalTablesFound}{' '}
                      tables · {snap.totalNumericFigures.toLocaleString('en-IN')} figures
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void onDeleteSnapshot(snap.id)}
                  aria-label="Delete snapshot"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#78716C] border border-[#E2DBD0] hover:text-[#8B2E1E] hover:border-[#8B2E1E] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              </div>

              {snap.topItems.length > 0 && (
                <div className="bg-white border border-[#E2DBD0] overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E2DBD0] bg-[#F4F0E8] text-[#57534E]">
                        <th className="py-2 px-3 w-12 font-normal">#</th>
                        <th className="py-2 px-3 font-normal">Lead</th>
                        <th className="py-2 px-3 w-24 text-right font-normal">Score</th>
                        <th className="py-2 px-3 w-20 text-right font-normal">Tables</th>
                        <th className="py-2 px-3 w-20 text-right font-normal">Figures</th>
                        <th className="py-2 px-3 w-16 text-right font-normal">PDF</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE1]">
                      {snap.topItems.slice(0, 10).map((item, idx) => (
                        <tr key={item.id}>
                          <td className="py-2 px-3 font-mono tabular-nums text-[#78716C]">
                            {idx + 1}
                          </td>
                          <td className="py-2 px-3">
                            <span className="font-medium text-[#1C1917]">
                              {item.suggestedHeadline || item.subject}
                            </span>
                            <span className="ml-2 text-[#78716C]">
                              {item.house === 'LS' ? 'LS' : 'RS'} Q.{item.questionNumber} ·{' '}
                              {item.ministry}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {item.compositeScore.toFixed(1)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {item.tableCount}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {item.numericTokenCount}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {item.pdfUrl && (
                              <a
                                href={item.pdfUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center text-[#8B2E1E] hover:underline"
                                aria-label="Open official PDF"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
