interface KpiStripProps {
  totalCollected: number;
  totalAnalyzed: number;
  totalTables: number;
  totalNumbers: number;
  bookmarkedCount: number;
}

export function KpiStrip({
  totalCollected,
  totalAnalyzed,
  totalTables,
  totalNumbers,
  bookmarkedCount,
}: KpiStripProps) {
  const stats = [
    { label: 'Questions Collected', value: totalCollected.toLocaleString('en-IN') },
    { label: 'Documents Analyzed', value: totalAnalyzed.toLocaleString('en-IN') },
    { label: 'Tables Extracted', value: totalTables.toLocaleString('en-IN') },
    { label: 'Numeric Figures', value: totalNumbers.toLocaleString('en-IN') },
    { label: 'Bookmarked Stories', value: bookmarkedCount.toLocaleString('en-IN') },
  ];

  return (
    <section className="border-b border-[#E2DBD0] bg-white">
      <div className="max-w-[1380px] mx-auto px-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#E2DBD0]">
          {stats.map((item) => (
            <div key={item.label} className="py-4 px-4 first:pl-0 last:pr-0">
              <p className="text-xs text-[#78716C]">{item.label}</p>
              <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-[#1C1917]">
                {item.value}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
