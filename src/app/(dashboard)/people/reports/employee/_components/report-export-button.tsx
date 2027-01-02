"use client";

import { Download } from "lucide-react";
import { toast } from "sonner";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { toCSV, downloadCSV } from "@/lib/csv-export";
import { istTodayKey } from "@/lib/india-time";

// A reusable "Export CSV" button for the employee reports. The parent (a server
// component) has already computed every filtered row, so the button simply
// serialises the in-memory data — no re-query, no client-side data access.
export function ReportExportButton({
  filename,
  headers,
  rows,
}: {
  filename: string;
  headers: string[];
  rows: (string | number | null | undefined)[][];
}) {
  function handleExport() {
    if (rows.length === 0) {
      toast.info("Nothing to export for the current filters.");
      return;
    }
    const csv = toCSV(headers, rows);
    const stamp = istTodayKey();
    downloadCSV(`${filename}-${stamp}.csv`, csv);
    toast.success(`Exported ${rows.length} row${rows.length === 1 ? "" : "s"}.`);
  }

  return (
    <button type="button" className={LOOK_BUTTON} onClick={handleExport}>
      <Download className="size-4 text-emerald-600" aria-hidden />
      Export CSV
    </button>
  );
}
