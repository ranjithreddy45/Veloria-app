"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Archive, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { saveReportRun } from "@/actions/hr-ops-reports.actions";

/** Print the report as it is on screen (the browser saves it as a PDF). */
export function PrintButton() {
  return (
    <Button type="button" variant="outline" size="sm" className="gap-1.5 print:hidden" onClick={() => window.print()}>
      <Printer className="size-4" /> Print
    </Button>
  );
}

/** Management: keep this report in the run history with the ids it counted. */
export function SaveRunButton({ reportKey, range }: { reportKey: string; range: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="gap-1.5 print:hidden"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const r = await saveReportRun(reportKey, range);
        setBusy(false);
        if (!r.success) return void toast.error(r.error);
        toast[r.data.status === "OK" ? "success" : "error"](r.data.status === "OK" ? "Saved to the run history" : "Saved, but the figures did not reconcile: see the run history");
        router.refresh();
      }}
    >
      <Archive className="size-4" /> Save run
    </Button>
  );
}
