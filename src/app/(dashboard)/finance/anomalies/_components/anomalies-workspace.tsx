"use client";

// ============================================================
// Anomalies workspace — the interactive shell for Finance · Anomalies.
// Stat tiles, a status filter (segmented), the review table, and an admin
// "Run detection" button. Resolving / ignoring posts a server action and
// refreshes the route. Money is shown with numeric + formatINR.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import {
  ScanLine,
  Check,
  Ban,
  ExternalLink,
  Sparkles,
} from "lucide-react";
import { formatINR } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { type SegmentOption } from "@/components/ui/segmented-control";
import { Badge } from "@/components/ui/badge";
import { MetricStrip } from "@/components/ui/metric-strip";
import { ListBody, ListCard, ListTab, ListTabs } from "@/components/ui/list-card";
import { LOOK_LINK, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { INDIA_TZ } from "@/lib/india-time";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import {
  detectAnomalies,
  setAnomalyStatus,
  type AnomalyRow,
} from "@/actions/finance-anomaly.actions";

type StatusParam = "all" | "open" | "resolved" | "ignored";
type Severity = "LOW" | "MEDIUM" | "HIGH";

const FILTER_OPTIONS: SegmentOption<StatusParam>[] = [
  { value: "all", label: "All", tone: "neutral" },
  { value: "open", label: "Open", tone: "danger" },
  { value: "resolved", label: "Resolved", tone: "done" },
  { value: "ignored", label: "Ignored", tone: "na" },
];

// The design's pastel badge families.
const SEVERITY_TONE: Record<Severity, "red" | "gold" | "grey"> = { HIGH: "red", MEDIUM: "gold", LOW: "grey" };
const SEVERITY_WORD: Record<Severity, string> = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
const STATUS_TONE: Record<string, "red" | "teal" | "grey"> = { OPEN: "red", RESOLVED: "teal", IGNORED: "grey" };
const STATUS_WORD: Record<string, string> = { OPEN: "Open", RESOLVED: "Resolved", IGNORED: "Ignored" };

const TYPE_LABEL: Record<string, string> = {
  DUPLICATE_PAYMENT: "Duplicate payment",
  ROUND_AMOUNT: "Round amount",
  WEEKEND_LARGE: "Weekend large entry",
  UNBALANCED: "Unbalanced entry",
  OUTLIER: "Outlier",
};

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: INDIA_TZ });
}

interface Props {
  canWrite: boolean;
  anomalies: AnomalyRow[];
  stats: { open: number; high: number; medium: number; low: number };
  filter: StatusParam;
}

export function AnomaliesWorkspace({ canWrite, anomalies, stats, filter }: Props) {
  const router = useRouter();
  const [running, setRunning] = React.useState(false);
  const [pendingId, setPendingId] = React.useState<string | null>(null);

  function setFilter(next: StatusParam) {
    const qs = next === "all" ? "" : `?status=${next}`;
    router.push(`/finance/anomalies${qs}`);
  }

  async function runDetection() {
    setRunning(true);
    try {
      const res = await detectAnomalies();
      if (res.success) {
        const { created } = res.data;
        toast.success(
          created > 0
            ? `Detection complete — ${created} new ${created === 1 ? "anomaly" : "anomalies"} flagged.`
            : "Detection complete — no new anomalies.",
        );
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Could not run detection.");
    } finally {
      setRunning(false);
    }
  }

  async function changeStatus(id: string, status: "RESOLVED" | "IGNORED") {
    setPendingId(id);
    try {
      const res = await setAnomalyStatus(id, status);
      if (res.success) {
        toast.success(status === "RESOLVED" ? "Marked resolved." : "Marked ignored.");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Could not update anomaly.");
    } finally {
      setPendingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Anomalies"
        description="Investigate unusual payments and ledger entries, then resolve or ignore each alert."
        actions={
          canWrite ? (
            <Button onClick={runDetection} disabled={running}>
              <ScanLine className="size-4" />
              {running ? "Scanning…" : "Run detection"}
            </Button>
          ) : undefined
        }
      />

      {/* The review queue in one line (the owner's design). */}
      <MetricStrip>
        <StatTile label="Open anomalies" value={stats.open} sub="Awaiting review" />
        <StatTile label="High severity" value={stats.high} sub="Likely fraud" />
        <StatTile label="Medium severity" value={stats.medium} sub="Worth a look" />
        <StatTile label="Low severity" value={stats.low} sub="Informational" />
      </MetricStrip>

      {/* One list card: the status filter is its tab row. */}
      <ListCard>
        <ListTabs label="Filter anomalies by status">
          {FILTER_OPTIONS.map((o) => (
            <ListTab key={o.value} active={filter === o.value} count={o.value === "open" ? stats.open : null} onClick={() => setFilter(o.value)}>
              {o.label}
            </ListTab>
          ))}
        </ListTabs>
        {anomalies.length === 0 ? (
          <EmptyState
            tone="success"
            icon={<Sparkles className="size-5" />}
            title="No anomalies: the books look clean"
            description={
              filter === "all"
                ? canWrite
                  ? "Run detection to scan payments and the ledger for irregularities."
                  : "Nothing flagged yet."
                : "Nothing matches this filter."
            }
          />
        ) : (
          <ListBody>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Alert</TableHead>
                <TableHead className="w-[120px]">Severity</TableHead>
                <TableHead className="w-[140px] text-right">Amount</TableHead>
                <TableHead className="w-[130px]">Detected</TableHead>
                <TableHead className="w-[120px]">Status</TableHead>
                {canWrite && <TableHead className="w-[200px] text-right">Actions</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {anomalies.map((a) => {
                const sev = (a.severity as Severity) ?? "MEDIUM";
                const busy = pendingId === a.id;
                return (
                  <TableRow key={a.id}>
                    {/* The finding is read in full, so it wraps under the alert's name. */}
                    <TableCell className="min-w-[240px] max-w-[460px] whitespace-normal py-3">
                      <span className={LOOK_ROW_NAME}>{TYPE_LABEL[a.type] ?? a.type}</span>
                      <span className={LOOK_ROW_SUB}>{a.message}</span>
                    </TableCell>
                    <TableCell>
                      <Badge variant={SEVERITY_TONE[sev]} dot>{SEVERITY_WORD[sev]}</Badge>
                    </TableCell>
                    <TableCell className="text-right numeric">
                      {a.amount === null ? "—" : <b>{formatINR(a.amount)}</b>}
                    </TableCell>
                    <TableCell className="numeric">
                      {fmtDate(a.detectedAt)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_TONE[a.status] ?? "red"} dot>{STATUS_WORD[a.status] ?? a.status}</Badge>
                    </TableCell>
                    {canWrite && (
                      <TableCell className="text-right">
                        {a.status === "OPEN" ? (
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              className="max-sm:h-10"
                              disabled={busy}
                              onClick={() => changeStatus(a.id, "RESOLVED")}
                            >
                              <Check className="size-3.5" />
                              Resolve
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="max-sm:h-10"
                              disabled={busy}
                              onClick={() => changeStatus(a.id, "IGNORED")}
                            >
                              <Ban className="size-3.5" />
                              Ignore
                            </Button>
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => changeStatus(a.id, "RESOLVED")}
                            className="text-muted-foreground max-sm:h-10"
                          >
                            Reopen as resolved
                          </Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          </ListBody>
        )}
      </ListCard>

      <p className="flex items-start gap-1.5 text-[12px] leading-relaxed text-muted-foreground">
        <ExternalLink aria-hidden className="mt-0.5 size-3 shrink-0" />
        <span>
          Anomalies are flagged by simple rules. Always confirm against source documents before acting. Shareable statements for
          the accountant live in{" "}
          <Link href="/finance/reports" className={LOOK_LINK}>
            Reports
          </Link>
          .
        </span>
      </p>
    </div>
  );
}
