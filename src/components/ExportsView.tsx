import { useState } from 'react';
import { Check, Copy, Download, FileSpreadsheet, FileText, Table as TableIcon } from 'lucide-react';
import {
  buildAllTablesBundleCsv,
  buildGoogleSheetsTsv,
  buildRankedReportCsv,
  buildRankedReportMarkdown,
  downloadRankedReportExcel,
  slugifyFilename,
  triggerFileDownload,
} from '../lib/exports.ts';
import type { QuestionRecord } from '../types/parliament.ts';

interface ExportsViewProps {
  records: QuestionRecord[];
  reportTitle: string;
}

export function ExportsView({ records, reportTitle }: ExportsViewProps) {
  const [copiedMd, setCopiedMd] = useState(false);
  const [copiedSheets, setCopiedSheets] = useState(false);

  const analyzed = records.filter((r) => Boolean(r.analysis));
  const withTables = analyzed.filter((r) => (r.analysis?.tableCount || 0) > 0);
  const totalTables = analyzed.reduce((s, r) => s + (r.analysis?.tableCount || 0), 0);

  const markdownPreview = buildRankedReportMarkdown(records.slice(0, 10), reportTitle);

  const handleDownloadExcel = () => {
    downloadRankedReportExcel(records, reportTitle);
  };

  const handleDownloadCsv = () => {
    const csv = buildRankedReportCsv(records);
    triggerFileDownload(csv, `${slugifyFilename(reportTitle)}-sheets.csv`, 'text/csv');
  };

  const handleCopySheets = async () => {
    const tsv = buildGoogleSheetsTsv(records);
    try {
      await navigator.clipboard.writeText(tsv);
      setCopiedSheets(true);
      setTimeout(() => setCopiedSheets(false), 1800);
    } catch {
      setCopiedSheets(false);
    }
  };

  const handleDownloadMarkdown = () => {
    const md = buildRankedReportMarkdown(records, reportTitle);
    triggerFileDownload(md, `${slugifyFilename(reportTitle)}-digest.md`, 'text/markdown');
  };

  const handleDownloadTablesBundle = () => {
    const csv = buildAllTablesBundleCsv(withTables);
    triggerFileDownload(csv, `${slugifyFilename(reportTitle)}-all-tables.csv`, 'text/csv');
  };

  const handleCopyMarkdown = async () => {
    const md = buildRankedReportMarkdown(records, reportTitle);
    try {
      await navigator.clipboard.writeText(md);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      setCopiedMd(false);
    }
  };

  return (
    <section className="max-w-[1380px] mx-auto px-6 py-10">
      <div className="pb-6 border-b border-[#E2DBD0]">
        <h2 className="font-serif text-3xl font-semibold text-[#1C1917]">Exports &amp; Digests</h2>
        <p className="mt-1.5 text-sm text-[#57534E]">
          All CSV, Excel, and Google Sheets exports ({records.length} records, {totalTables}{' '}
          extracted tables) are UTF-8 encoded, sorted descending by Data Richness Score, and
          contain exactly 10 columns: Question Date, Question Asked By, Ministry, Headline,
          Document Notes, Data Story Ideas / Possible Headlines, PDF / Document Link, House,
          Session, and Tables Found.
        </p>
      </div>

      {records.length === 0 ? (
        <div className="py-16 text-center border-b border-[#E2DBD0]">
          <p className="font-serif text-xl text-[#1C1917]">No collected records ready to export</p>
          <p className="mt-1.5 text-sm text-[#57534E]">
            Run a Complete Session or Select Date sweep on the Research Desk first to populate your
            ranked export files.
          </p>
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          <div className="bg-white border border-[#E2DBD0] p-6 flex flex-col justify-between">
            <div>
              <FileSpreadsheet className="w-5 h-5 text-[#1B4332] mb-3" />
              <h3 className="font-serif text-xl font-semibold text-[#1C1917]">
                Excel Workbook (.xlsx)
              </h3>
              <p className="mt-2 text-sm text-[#57534E] leading-relaxed">
                Clean 10-column newsroom Excel sheet with clickable official PDF links, numeric
                table counts, and descending Data Richness Score ranking.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadExcel}
              className="mt-6 w-full py-2.5 px-4 text-sm font-medium bg-[#1B4332] text-white hover:bg-[#143326] cursor-pointer"
            >
              Download .xlsx
            </button>
          </div>

          <div className="bg-white border border-[#E2DBD0] p-6 flex flex-col justify-between">
            <div>
              <Download className="w-5 h-5 text-[#1B4332] mb-3" />
              <h3 className="font-serif text-xl font-semibold text-[#1C1917]">
                Google Sheets (.csv / Copy)
              </h3>
              <p className="mt-2 text-sm text-[#57534E] leading-relaxed">
                Same exact 10 columns with UTF-8 BOM encoding (no broken characters) ready to
                import or paste straight into Google Sheets.
              </p>
            </div>
            <div className="mt-6 flex gap-2">
              <button
                type="button"
                onClick={handleDownloadCsv}
                className="flex-1 py-2.5 px-3 text-sm font-medium bg-[#1C1917] text-white hover:bg-[#3A3532] cursor-pointer"
              >
                Download CSV
              </button>
              <button
                type="button"
                onClick={handleCopySheets}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-medium bg-white border border-[#CFC6B8] text-[#1C1917] hover:border-[#1C1917] cursor-pointer"
              >
                {copiedSheets ? (
                  <Check className="w-3.5 h-3.5 text-[#1B4332]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedSheets ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          <div className="bg-white border border-[#E2DBD0] p-6 flex flex-col justify-between">
            <div>
              <FileText className="w-5 h-5 text-[#8B2E1E] mb-3" />
              <h3 className="font-serif text-xl font-semibold text-[#1C1917]">
                Newsroom Digest (.md)
              </h3>
              <p className="mt-2 text-sm text-[#57534E] leading-relaxed">
                Editorial briefing ordered Rank 1 onward with scores, data periods, research notes,
                key figures, caveats, and inline table previews.
              </p>
            </div>
            <div className="mt-6 flex gap-2">
              <button
                type="button"
                onClick={handleDownloadMarkdown}
                className="flex-1 py-2.5 px-3 text-sm font-medium bg-[#8B2E1E] text-white hover:bg-[#722416] cursor-pointer"
              >
                Download .md
              </button>
              <button
                type="button"
                onClick={handleCopyMarkdown}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-medium bg-white border border-[#CFC6B8] text-[#1C1917] hover:border-[#1C1917] cursor-pointer"
              >
                {copiedMd ? (
                  <Check className="w-3.5 h-3.5 text-[#1B4332]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedMd ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          <div className="bg-white border border-[#E2DBD0] p-6 flex flex-col justify-between">
            <div>
              <TableIcon className="w-5 h-5 text-[#78350F] mb-3" />
              <h3 className="font-serif text-xl font-semibold text-[#1C1917]">
                Tables Bundle (CSV)
              </h3>
              <p className="mt-2 text-sm text-[#57534E] leading-relaxed">
                All {totalTables} extracted annexure and inline tables from {withTables.length}{' '}
                replies ordered by parent Data Richness rank.
              </p>
            </div>
            <button
              type="button"
              disabled={totalTables === 0}
              onClick={handleDownloadTablesBundle}
              className="mt-6 w-full py-2.5 px-4 text-sm font-medium bg-[#78350F] text-white hover:bg-[#5E290C] cursor-pointer disabled:opacity-40"
            >
              Download Tables
            </button>
          </div>
        </div>
      )}

      {records.length > 0 && (
        <div className="mt-10">
          <h3 className="text-xs font-medium text-[#57534E] mb-2">
            Markdown Digest Preview (Top 10 ranked replies)
          </h3>
          <pre className="bg-white border border-[#E2DBD0] p-5 text-xs font-mono text-[#1C1917] overflow-x-auto max-h-[380px] whitespace-pre-wrap leading-relaxed">
            {markdownPreview}
          </pre>
        </div>
      )}
    </section>
  );
}
