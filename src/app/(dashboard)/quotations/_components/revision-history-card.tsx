import { History } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import { formatDateTime } from "@/lib/utils";
import type { QuotationRevisionRow } from "@/actions/quote-revision.actions";

const inr = (n: number) => "₹" + (Math.round(n * 100) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });

const SYNC_META: Record<string, { label: string; hue: "emerald" | "slate" | "rose" | "amber" }> = {
  SYNCED: { label: "Invoice updated", hue: "emerald" },
  NO_INVOICE: { label: "No invoice yet", hue: "slate" },
  BLOCKED: { label: "Invoice blocked", hue: "rose" },
  FAILED: { label: "Invoice not updated", hue: "amber" },
};

/**
 * The in-place edits of an approved / sent / booked quote: who changed it,
 * when, why, what changed, the total before → after and what happened to the
 * linked invoice. Newest first.
 */
export function RevisionHistoryCard({ revisions }: { revisions: QuotationRevisionRow[] }) {
  if (revisions.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="h-4 w-4" /> Revision history
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-body">
        {revisions.map((r) => {
          const sync = r.invoiceSyncStatus ? SYNC_META[r.invoiceSyncStatus] : null;
          const moved = Math.abs(r.grandTotalAfter - r.grandTotalBefore) > 0.004;
          return (
            <div key={r.id} className="space-y-1.5 border-b pb-3 last:border-b-0 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <span className="font-medium">
                  Revision <span className="numeric">{r.revisionNo}</span>
                </span>
                <span className="shrink-0 whitespace-nowrap text-detail text-muted-foreground">
                  {r.editedByName ?? "—"} · <span className="numeric">{formatDateTime(r.createdAt)}</span>
                </span>
              </div>
              <p className="text-muted-foreground">
                <span className="text-foreground/80">Reason:</span> {r.reason}
              </p>
              {r.changeSummary && <p className="text-detail text-muted-foreground">{r.changeSummary}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <span className="numeric text-detail">
                  {inr(r.grandTotalBefore)} → <span className="font-semibold">{inr(r.grandTotalAfter)}</span>
                  {moved && (
                    <span className={r.grandTotalAfter > r.grandTotalBefore ? " text-success" : " text-destructive"}>
                      {" "}
                      ({r.grandTotalAfter > r.grandTotalBefore ? "+" : "−"}
                      {inr(Math.abs(r.grandTotalAfter - r.grandTotalBefore))})
                    </span>
                  )}
                </span>
                {sync && <StatusPill label={sync.label} hue={sync.hue} size="xs" />}
              </div>
              {r.invoiceSyncNote && r.invoiceSyncStatus !== "NO_INVOICE" && (
                <p className="text-detail text-muted-foreground">{r.invoiceSyncNote}</p>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
