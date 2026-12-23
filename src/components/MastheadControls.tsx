import { Calendar, ExternalLink, RefreshCw, Square } from 'lucide-react';
import type {
  HouseSelection,
  SearchMode,
  SessionsDiscoveryResponse,
} from '../types/parliament.ts';

interface MastheadControlsProps {
  sessions: SessionsDiscoveryResponse | null;
  sessionsLoading: boolean;
  sessionsError: string | null;
  onRefreshSessions: () => void;

  searchMode: SearchMode;
  onSearchModeChange: (mode: SearchMode) => void;

  houseSelection: HouseSelection;
  onHouseChange: (house: HouseSelection) => void;

  lsTerm: number;
  onLsTermChange: (term: number) => void;
  lsSession: number;
  onLsSessionChange: (session: number) => void;

  rsSession: number;
  onRsSessionChange: (session: number) => void;

  selectedDateIso: string; // YYYY-MM-DD
  onSelectedDateIsoChange: (iso: string) => void;

  questionTypeFilter: string;
  onQuestionTypeFilterChange: (type: string) => void;
  maxDocs: number; // 0 = ALL
  onMaxDocsChange: (n: number) => void;

  isRunning: boolean;
  onStartResearch: () => void;
  onStopResearch: () => void;
}

const HOUSE_OPTIONS: Array<{ id: HouseSelection; label: string }> = [
  { id: 'LS', label: 'Lok Sabha' },
  { id: 'RS', label: 'Rajya Sabha' },
  { id: 'BOTH', label: 'Both Houses' },
];

function dotDateToIso(dot: string): string {
  const parts = dot.split('.');
  if (parts.length === 3 && parts[2].length === 4) {
    return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
  }
  return dot;
}

function formatReadableDotDate(dot: string): string {
  const parts = dot.split('.');
  if (parts.length !== 3) return dot;
  const d = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
  if (Number.isNaN(d.getTime())) return dot;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatSessionDateRange(session: {
  firstSittingDate?: string;
  lastSittingDate?: string;
  isOngoing?: boolean;
}): string {
  if (session.firstSittingDate && session.lastSittingDate) {
    if (session.firstSittingDate === session.lastSittingDate) {
      return `(${session.firstSittingDate})`;
    }
    return `(${session.firstSittingDate} – ${session.lastSittingDate})`;
  }
  return '';
}

function formatSessionOptionLabel(session: {
  sessionNumber: number;
  firstSittingDate?: string;
  lastSittingDate?: string;
  isOngoing?: boolean;
}): string {
  const range = formatSessionDateRange(session);
  const ongoing = session.isOngoing ? ' – Ongoing' : '';
  return `Session (${session.sessionNumber})${range ? ` ${range}` : ''}${ongoing}`;
}

export function MastheadControls({
  sessions,
  sessionsLoading,
  sessionsError,
  onRefreshSessions,
  searchMode,
  onSearchModeChange,
  houseSelection,
  onHouseChange,
  lsTerm,
  onLsTermChange,
  lsSession,
  onLsSessionChange,
  rsSession,
  onRsSessionChange,
  selectedDateIso,
  onSelectedDateIsoChange,
  questionTypeFilter,
  onQuestionTypeFilterChange,
  maxDocs,
  onMaxDocsChange,
  isRunning,
  onStartResearch,
  onStopResearch,
}: MastheadControlsProps) {
  const activeLsTermObj = sessions?.lokSabha.terms.find((t) => t.termNumber === lsTerm);
  const lsSessionOptions = activeLsTermObj?.sessions || [];
  const selectedLsInfo = lsSessionOptions.find((s) => s.sessionNumber === lsSession) || null;
  const rsSessionOptions = sessions?.rajyaSabha.sessions || [];
  const selectedRsInfo = rsSessionOptions.find((s) => s.sessionNumber === rsSession) || null;

  // Gather latest available sitting dates across selected house(s) for one-click chips
  const quickSittingDates = Array.from(
    new Set([
      ...(houseSelection === 'LS' || houseSelection === 'BOTH'
        ? sessions?.lokSabha.latestSession?.sittingDates || []
        : []),
      ...(houseSelection === 'RS' || houseSelection === 'BOTH'
        ? sessions?.rajyaSabha.latestSession?.sittingDates || []
        : []),
    ]),
  )
    .sort((a, b) => b.split('.').reverse().join('').localeCompare(a.split('.').reverse().join('')))
    .slice(0, 8);

  const latestLs = sessions?.lokSabha.latestSession;
  const latestRs = sessions?.rajyaSabha.latestSession;

  return (
    <section className="border-b border-[#E2DBD0] bg-[#FBF9F5]">
      <div className="max-w-[1380px] mx-auto px-6 py-8">
        {/* Editorial masthead title row */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-6 border-b border-[#E2DBD0]">
          <div className="max-w-3xl">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#57534E] mb-3">
              <span>Live Official Sources</span>
              <span aria-hidden="true">·</span>
              <a
                href="https://sansad.in/ls/questions/questions-and-answers"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-[#8B2E1E] transition-colors"
              >
                Lok Sabha Q&A <ExternalLink className="w-3 h-3" />
              </a>
              <span aria-hidden="true">·</span>
              <a
                href="https://sansad.in/rs/questions/questions-and-answers"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-[#1B4332] transition-colors"
              >
                Rajya Sabha Q&A <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <h1 className="font-serif text-3xl sm:text-4xl font-semibold tracking-tight text-[#1C1917] leading-tight">
              Parliamentary Data Research Assistant
            </h1>
            <p className="mt-2.5 text-[15px] text-[#57534E] leading-relaxed max-w-2xl">
              Collect and analyze every published Lok Sabha and Rajya Sabha reply directly from
              sansad.in—by complete session or by exact sitting date—with automatic table
              extraction, classification, and Google Sheets export.
            </p>
          </div>

          {/* Latest auto-detected session summary */}
          <div className="shrink-0 bg-[#F4F0E8] border border-[#E2DBD0] px-5 py-3.5 min-w-[360px]">
            <div className="flex items-center justify-between gap-4 mb-2">
              <span className="text-xs font-medium text-[#57534E]">Latest detected sessions</span>
              <button
                type="button"
                onClick={onRefreshSessions}
                disabled={sessionsLoading || isRunning}
                className="inline-flex items-center gap-1 text-xs text-[#57534E] hover:text-[#1C1917] transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${sessionsLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
            {sessionsLoading && !sessions ? (
              <p className="text-xs font-mono text-[#78716C]">Checking sansad.in…</p>
            ) : sessionsError && !sessions ? (
              <p className="text-xs text-[#8B2E1E]">{sessionsError}</p>
            ) : (
              <div className="space-y-1.5 text-xs font-mono tabular-nums text-[#1C1917]">
                <div className="flex items-center justify-between gap-4">
                  <span className="font-sans text-[#8B2E1E] font-medium shrink-0">Lok Sabha</span>
                  <span className="text-right">
                    {latestLs
                      ? `${latestLs.termNumber}th · ${formatSessionOptionLabel(latestLs)}`
                      : 'Unavailable'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span className="font-sans text-[#1B4332] font-medium shrink-0">Rajya Sabha</span>
                  <span className="text-right">
                    {latestRs ? formatSessionOptionLabel(latestRs) : 'Unavailable'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Mode Switcher Row: Complete Session vs Select Date */}
        <div className="pt-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-[#57534E]">Collection Mode</span>
            <div className="inline-flex bg-[#F4F0E8] border border-[#E2DBD0] p-0.5">
              <button
                type="button"
                disabled={isRunning}
                onClick={() => onSearchModeChange('session')}
                className={`px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60 ${
                  searchMode === 'session'
                    ? 'bg-white text-[#1C1917] shadow-xs'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                Complete Session
              </button>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => onSearchModeChange('date')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60 ${
                  searchMode === 'date'
                    ? 'bg-white text-[#1C1917] shadow-xs'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                Select Date
              </button>
            </div>
          </div>

          <p className="text-xs text-[#78716C]">
            {searchMode === 'date'
              ? 'No document limit — collects and analyzes every published reply for the selected date.'
              : 'Collects all official DOCX/PDF replies directly from sansad.in with zero AI quota bottlenecks.'}
          </p>
        </div>

        {/* Main Control Grid */}
        {searchMode === 'session' ? (
          <div className="pt-4 space-y-3">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
              {/* House segmented selector */}
              <div className="lg:col-span-3">
                <label className="block text-xs font-medium text-[#57534E] mb-1.5">House</label>
                <div className="grid grid-cols-3 bg-[#F4F0E8] border border-[#E2DBD0] p-0.5">
                  {HOUSE_OPTIONS.map((opt) => {
                    const active = houseSelection === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={isRunning}
                        onClick={() => onHouseChange(opt.id)}
                        className={`py-2 px-2 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60 ${
                          active
                            ? 'bg-white text-[#1C1917] shadow-xs'
                            : 'text-[#57534E] hover:text-[#1C1917]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(houseSelection === 'LS' || houseSelection === 'BOTH') && (
                <div className={houseSelection === 'BOTH' ? 'lg:col-span-5' : 'lg:col-span-5'}>
                  <label htmlFor="ls-session-select" className="block text-xs font-medium text-[#57534E] mb-1.5">
                    Lok Sabha Session
                  </label>
                  <div className="flex gap-1.5">
                    <select
                      id="ls-term-select"
                      aria-label="Lok Sabha Term"
                      value={lsTerm}
                      disabled={isRunning || !sessions}
                      onChange={(e) => onLsTermChange(Number(e.target.value))}
                      className="w-[74px] shrink-0 bg-white border border-[#CFC6B8] px-2 py-2 text-xs font-mono text-[#1C1917] focus:outline-none focus:border-[#8B2E1E] disabled:opacity-60"
                    >
                      {(sessions?.lokSabha.terms || [{ termNumber: 18, sessions: [] }]).map((t) => (
                        <option key={t.termNumber} value={t.termNumber}>
                          {t.termNumber}th
                        </option>
                      ))}
                    </select>
                    <select
                      id="ls-session-select"
                      value={lsSession}
                      disabled={isRunning || lsSessionOptions.length === 0}
                      onChange={(e) => onLsSessionChange(Number(e.target.value))}
                      className="flex-1 min-w-0 bg-white border border-[#CFC6B8] px-2.5 py-2 text-xs font-mono tabular-nums text-[#1C1917] focus:outline-none focus:border-[#8B2E1E] disabled:opacity-60"
                    >
                      {lsSessionOptions.map((s) => (
                        <option key={s.sessionNumber} value={s.sessionNumber}>
                          {formatSessionOptionLabel(s)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {(houseSelection === 'RS' || houseSelection === 'BOTH') && (
                <div className={houseSelection === 'BOTH' ? 'lg:col-span-4' : 'lg:col-span-5'}>
                  <label htmlFor="rs-session-select" className="block text-xs font-medium text-[#57534E] mb-1.5">
                    Rajya Sabha Session
                  </label>
                  <select
                    id="rs-session-select"
                    value={rsSession}
                    disabled={isRunning || rsSessionOptions.length === 0}
                    onChange={(e) => onRsSessionChange(Number(e.target.value))}
                    className="w-full bg-white border border-[#CFC6B8] px-2.5 py-2 text-xs font-mono tabular-nums text-[#1C1917] focus:outline-none focus:border-[#1B4332] disabled:opacity-60"
                  >
                    {rsSessionOptions.map((s) => (
                      <option key={s.sessionNumber} value={s.sessionNumber}>
                        {formatSessionOptionLabel(s)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {houseSelection !== 'BOTH' && (
                <div className="lg:col-span-2">
                  <label htmlFor="max-docs-select" className="block text-xs font-medium text-[#57534E] mb-1.5">
                    Scope
                  </label>
                  <select
                    id="max-docs-select"
                    value={maxDocs}
                    disabled={isRunning}
                    onChange={(e) => onMaxDocsChange(Number(e.target.value))}
                    className="w-full bg-white border border-[#CFC6B8] px-2.5 py-2 text-xs font-mono text-[#1C1917] focus:outline-none focus:border-[#8B2E1E] disabled:opacity-60"
                  >
                    <option value={0}>All documents</option>
                    <option value={25}>First 25 docs</option>
                    <option value={50}>First 50 docs</option>
                    <option value={100}>First 100 docs</option>
                    <option value={250}>First 250 docs</option>
                  </select>
                </div>
              )}

              {houseSelection !== 'BOTH' && (
                <div className="lg:col-span-2 flex gap-2">
                  {isRunning ? (
                    <button
                      type="button"
                      onClick={onStopResearch}
                      className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-medium bg-[#1C1917] text-white hover:bg-[#3A3532] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      Stop Run
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onStartResearch}
                      className="w-full py-2 px-4 text-sm font-medium bg-[#8B2E1E] text-white hover:bg-[#722416] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      Start Research
                    </button>
                  )}
                </div>
              )}
            </div>

            {houseSelection === 'BOTH' && (
              <div className="flex flex-wrap items-end justify-end gap-4">
                <div className="w-56">
                  <label htmlFor="max-docs-select" className="block text-xs font-medium text-[#57534E] mb-1.5">
                    Scope
                  </label>
                  <select
                    id="max-docs-select"
                    value={maxDocs}
                    disabled={isRunning}
                    onChange={(e) => onMaxDocsChange(Number(e.target.value))}
                    className="w-full bg-white border border-[#CFC6B8] px-2.5 py-2 text-xs font-mono text-[#1C1917] focus:outline-none focus:border-[#8B2E1E] disabled:opacity-60"
                  >
                    <option value={0}>All documents (Complete)</option>
                    <option value={25}>First 25 docs</option>
                    <option value={50}>First 50 docs</option>
                    <option value={100}>First 100 docs</option>
                    <option value={250}>First 250 docs</option>
                  </select>
                </div>
                <div className="w-48">
                  {isRunning ? (
                    <button
                      type="button"
                      onClick={onStopResearch}
                      className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-medium bg-[#1C1917] text-white hover:bg-[#3A3532] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      Stop Run
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onStartResearch}
                      className="w-full py-2 px-4 text-sm font-medium bg-[#8B2E1E] text-white hover:bg-[#722416] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      Start Research
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="pt-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
            {/* House segmented selector */}
            <div className="lg:col-span-3">
              <label className="block text-xs font-medium text-[#57534E] mb-1.5">House</label>
              <div className="grid grid-cols-3 bg-[#F4F0E8] border border-[#E2DBD0] p-0.5">
                {HOUSE_OPTIONS.map((opt) => {
                  const active = houseSelection === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isRunning}
                      onClick={() => onHouseChange(opt.id)}
                      className={`py-2 px-2 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60 ${
                        active
                          ? 'bg-white text-[#1C1917] shadow-xs'
                          : 'text-[#57534E] hover:text-[#1C1917]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Date-Wise Mode Controls */}
            <div className="lg:col-span-7">
              <label htmlFor="date-picker-input" className="block text-xs font-medium text-[#57534E] mb-1.5">
                Sitting Date (collects all questions published on this date)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="date-picker-input"
                  type="date"
                  value={selectedDateIso}
                  disabled={isRunning}
                  onChange={(e) => onSelectedDateIsoChange(e.target.value)}
                  className="bg-white border border-[#CFC6B8] px-3 py-2 text-xs font-mono text-[#1C1917] focus:outline-none focus:border-[#8B2E1E] disabled:opacity-60"
                />
                {quickSittingDates.slice(0, 5).map((dot) => {
                  const iso = dotDateToIso(dot);
                  const active = selectedDateIso === iso;
                  return (
                    <button
                      key={dot}
                      type="button"
                      disabled={isRunning}
                      onClick={() => onSelectedDateIsoChange(iso)}
                      className={`px-2.5 py-2 text-xs font-mono border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'bg-[#1C1917] text-white border-[#1C1917]'
                          : 'bg-white text-[#57534E] border-[#CFC6B8] hover:text-[#1C1917]'
                      }`}
                    >
                      {formatReadableDotDate(dot)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Primary Start / Stop CTA */}
            <div className="lg:col-span-2 flex gap-2">
              {isRunning ? (
                <button
                  type="button"
                  onClick={onStopResearch}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-medium bg-[#1C1917] text-white hover:bg-[#3A3532] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop Run
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onStartResearch}
                  disabled={!selectedDateIso}
                  className="w-full py-2 px-4 text-sm font-medium bg-[#8B2E1E] text-white hover:bg-[#722416] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  Start Research
                </button>
              )}
            </div>
          </div>
        )}

        {/* Quiet secondary row for Question Type scope and session period context */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 text-xs text-[#57534E]">
          <div className="flex items-center gap-3">
            <span>Question type:</span>
            <div className="flex items-center gap-1">
              {[
                { id: 'ALL', label: 'All' },
                { id: 'UNSTARRED', label: 'Unstarred' },
                { id: 'STARRED', label: 'Starred' },
              ].map((qt) => (
                <button
                  key={qt.id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => onQuestionTypeFilterChange(qt.id)}
                  className={`px-2 py-0.5 text-xs transition-colors cursor-pointer disabled:opacity-60 ${
                    questionTypeFilter === qt.id
                      ? 'text-[#1C1917] font-semibold underline underline-offset-4 decoration-[#8B2E1E]'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  {qt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#78716C]">
            {searchMode === 'session' && (houseSelection === 'LS' || houseSelection === 'BOTH') && selectedLsInfo && (
              <span>
                LS: {formatSessionOptionLabel(selectedLsInfo)} · {selectedLsInfo.sittingDates.length} sitting{selectedLsInfo.sittingDates.length === 1 ? '' : 's'}
                {typeof selectedLsInfo.questionCount === 'number'
                  ? ` · ${selectedLsInfo.questionCount.toLocaleString('en-IN')} Q&As`
                  : ''}
              </span>
            )}
            {searchMode === 'session' &&
              houseSelection === 'BOTH' &&
              selectedLsInfo &&
              selectedRsInfo && <span aria-hidden="true">|</span>}
            {searchMode === 'session' && (houseSelection === 'RS' || houseSelection === 'BOTH') && selectedRsInfo && (
              <span>
                RS: {formatSessionOptionLabel(selectedRsInfo)} · {selectedRsInfo.sittingDates.length} sitting{selectedRsInfo.sittingDates.length === 1 ? '' : 's'}
                {typeof selectedRsInfo.questionCount === 'number'
                  ? ` · ${selectedRsInfo.questionCount.toLocaleString('en-IN')} Q&As`
                  : ''}
              </span>
            )}
            {searchMode === 'date' && selectedDateIso && (
              <span>Auto-matches the exact Parliament session containing {selectedDateIso}</span>
            )}
          </div>
        </div>

        {sessions?.warnings && sessions.warnings.length > 0 && (
          <div className="mt-4 px-4 py-2.5 bg-[#F4F0E8] border border-[#E2DBD0] text-xs text-[#8B2E1E]">
            {sessions.warnings.join(' · ')}
          </div>
        )}
      </div>
    </section>
  );
}
