import type { User } from 'firebase/auth';

export type WorkspaceView = 'desk' | 'saved' | 'sessions' | 'exports';

interface TopNavBarProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  user: User | null;
  authBusy: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceView; label: string }> = [
  { id: 'desk', label: 'Research Desk' },
  { id: 'saved', label: 'Saved Notes' },
  { id: 'sessions', label: 'Sessions' },
  { id: 'exports', label: 'Exports' },
];

export function TopNavBar({
  activeView,
  onSelectView,
  user,
  authBusy,
  onSignIn,
  onSignOut,
}: TopNavBarProps) {
  return (
    <header className="sticky top-0 z-30 bg-[#FBF9F5]/95 backdrop-blur-sm border-b border-[#E2DBD0]">
      <div className="max-w-[1380px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line brand wordmark */}
        <button
          type="button"
          onClick={() => onSelectView('desk')}
          className="font-serif text-xl font-semibold tracking-tight text-[#1C1917] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B2E1E]"
        >
          Parliamentary Desk
        </button>

        {/* Zone 2: 4 concise single-line navigation links */}
        <nav
          aria-label="Primary"
          className="flex items-center gap-6 overflow-x-auto no-scrollbar"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                className={`py-1 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b ${
                  isActive
                    ? 'text-[#1C1917] border-[#8B2E1E]'
                    : 'text-[#57534E] border-transparent hover:text-[#1C1917] hover:border-[#CFC6B8]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-3 shrink-0">
          {user ? (
            <button
              type="button"
              onClick={onSignOut}
              disabled={authBusy}
              title={user.email || 'Signed in journalist account'}
              className="px-4 py-2 text-xs font-medium text-[#1C1917] border border-[#CFC6B8] hover:border-[#1C1917] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              disabled={authBusy}
              className="px-4 py-2 text-xs font-medium text-white bg-[#8B2E1E] hover:bg-[#722416] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              {authBusy ? 'Signing In…' : 'Sign In'}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
