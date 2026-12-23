import { useEffect } from 'react';
import {
  ArrowDownWideNarrow,
  CalendarDays,
  CalendarRange,
  Download,
  FileSpreadsheet,
  Landmark,
  Play,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';

interface HowToUsePanelProps {
  open: boolean;
  onClose: () => void;
}

interface GuideStep {
  number: number;
  title: string;
  icon: typeof Landmark;
  accent: string;
  body: ReactNode;
}

const GUIDE_STEPS: GuideStep[] = [
  {
    number: 1,
    title: 'Select House',
    icon: Landmark,
    accent: 'text-[#8B2E1E] bg-[#8B2E1E]/10',
    body: (
      <>
        Choose <span className="font-mono text-[11px] bg-[#F4F0E8] border border-[#E2DBD0] px-1.5 py-0.5 text-[#1C1917]">Lok Sabha</span>,{' '}
        <span className="font-mono text-[11px] bg-[#F4F0E8] border border-[#E2DBD0] px-1.5 py-0.5 text-[#1C1917]">Rajya Sabha</span> or{' '}
        <span className="font-mono text-[11px] bg-[#F4F0E8] border border-[#E2DBD0] px-1.5 py-0.5 text-[#1C1917]">Both Houses</span>{' '}
        to decide which records to collect.
      </>
    ),
  },
  {
    number: 2,
    title: 'Select Session',
    icon: CalendarRange,
    accent: 'text-[#1B4332] bg-[#1B4332]/10',
    body: 'Choose the parliamentary session you want to research.',
  },
  {
    number: 3,
    title: 'Choose Collection Mode',
    icon: CalendarDays,
    accent: 'text-[#8B2E1E] bg-[#8B2E1E]/10',
    body: (
      <>
        Select <span className="font-mono text-[11px] bg-[#F4F0E8] border border-[#E2DBD0] px-1.5 py-0.5 text-[#1C1917]">Complete Session</span>{' '}
        to collect all Q&amp;As or{' '}
        <span className="font-mono text-[11px] bg-[#F4F0E8] border border-[#E2DBD0] px-1.5 py-0.5 text-[#1C1917]">Select Date</span>{' '}
        for a specific date.
      </>
    ),
  },
  {
    number: 4,
    title: 'Start Collection',
    icon: Play,
    accent: 'text-[#8B2E1E] bg-[#8B2E1E]/10',
    body: (
      <>
        Click <span className="font-medium bg-[#8B2E1E] text-white px-1.5 py-0.5 text-[11px]">Start Research</span>{' '}
        to fetch, download and analyse official Sansad documents.
      </>
    ),
  },
  {
    number: 5,
    title: 'View Results',
    icon: FileSpreadsheet,
    accent: 'text-[#1B4332] bg-[#1B4332]/10',
    body: 'Explore document notes, data classification, table counts and possible data story ideas.',
  },
  {
    number: 6,
    title: 'Understand the Ranking',
    icon: ArrowDownWideNarrow,
    accent: 'text-[#8B2E1E] bg-[#8B2E1E]/10',
    body: 'Documents are automatically ranked by data richness, with the most useful data-rich documents shown first.',
  },
  {
    number: 7,
    title: 'Export Data',
    icon: Download,
    accent: 'text-[#1B4332] bg-[#1B4332]/10',
    body: (
      <>
        Download the final results in{' '}
        <span className="font-mono text-[11px] bg-[#F4F0E8] border border-[#E2DBD0] px-1.5 py-0.5 text-[#1C1917]">Excel</span>{' '}
        or{' '}
        <span className="font-mono text-[11px] bg-[#F4F0E8] border border-[#E2DBD0] px-1.5 py-0.5 text-[#1C1917]">CSV</span>{' '}
        format.
      </>
    ),
  },
];

export function HowToUsePanel({ open, onClose }: HowToUsePanelProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="how-to-use-title"
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close How to Use guide"
        onClick={onClose}
        className="fixed inset-0 bg-[#1C1917]/35 backdrop-blur-[1px] cursor-pointer"
      />

      {/* Side panel */}
      <aside className="relative z-10 w-full max-w-md bg-[#FBF9F5] border-l border-[#E2DBD0] shadow-xl flex flex-col h-full">
        <div className="px-6 py-5 border-b border-[#E2DBD0] flex items-start justify-between gap-4 bg-[#F4F0E8]/60">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#8B2E1E]">
              Quick Start Guide
            </p>
            <h2
              id="how-to-use-title"
              className="mt-1 font-serif text-2xl font-semibold text-[#1C1917] leading-tight"
            >
              How to Use
            </h2>
            <p className="mt-1 text-xs text-[#57534E]">
              Follow these seven steps to collect, rank and export Parliament Q&amp;As.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className="p-1.5 text-[#57534E] hover:text-[#1C1917] border border-transparent hover:border-[#CFC6B8] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {GUIDE_STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.number}
                className="flex items-start gap-3.5 p-3.5 bg-white border border-[#E2DBD0]"
              >
                <div
                  className={`w-9 h-9 shrink-0 flex items-center justify-center border border-[#E2DBD0]/80 ${step.accent}`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono text-[#78716C]">
                      {String(step.number).padStart(2, '0')}
                    </span>
                    <h3 className="text-sm font-semibold text-[#1C1917] leading-snug">
                      {step.title}
                    </h3>
                  </div>
                  <p className="mt-1 text-xs text-[#57534E] leading-relaxed">
                    {step.body}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="px-6 py-4 border-t border-[#E2DBD0] bg-[#F4F0E8]/60 flex items-center justify-between gap-4">
          <span className="text-[11px] text-[#78716C]">
            Tip: Click any row in the results table to inspect full tables and notes.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium bg-[#1C1917] text-[#FBF9F5] hover:bg-[#3A3532] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Got it
          </button>
        </div>
      </aside>
    </div>
  );
}
