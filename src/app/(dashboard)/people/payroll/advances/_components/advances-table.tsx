"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, MoreHorizontal, Eye, Ban, CheckCircle2, Loader2, HandCoins, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toCSV, downloadCSV } from "@/lib/csv-export";
import { INDIA_TZ, istTodayKey } from "@/lib/india-time";
import {
  cancelAdvance, closeAdvance, getAdvanceDetail,
  type AdvanceListRow, type AdvanceDetail,
} from "@/actions/hr-advance.actions";
import { LOOK_LABEL } from "@/lib/ui/workspace-look";
import {
  Face, ListBody, ListCard, ListFooter, ListSearch, ListTab, ListTabs, ListToolbar, listToolClass,
} from "@/components/ui/list-card";
import { EmptyState } from "@/components/ui/empty-state";

const MONTH_LABEL = [
  "", "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

// What HR calls each stored status.
const STATUS_LABEL: Record<string, string> = { ACTIVE: "Recovering", CLOSED: "Settled", CANCELLED: "Cancelled" };

const STATUS_HUE: Record<string, Hue> = {
  ACTIVE: "emerald",
  CLOSED: "slate",
  CANCELLED: "rose",
};

const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

const startLabel = (r: { startMonth: number; startFy: string }) =>
  `${MONTH_LABEL[r.startMonth] ?? r.startMonth} · FY ${r.startFy}`;

export function AdvancesTable({ rows }: { rows: AdvanceListRow[] }) {
  const router = useRouter();

  const [detailId, setDetailId] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<AdvanceDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = React.useState(false);

  const [cancelTarget, setCancelTarget] = React.useState<AdvanceListRow | null>(null);
  const [cancelReason, setCancelReason] = React.useState("");
  const [closeTarget, setCloseTarget] = React.useState<AdvanceListRow | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function openDetail(id: string) {
    setDetailId(id);
    setDetail(null);
    setLoadingDetail(true);
    const d = await getAdvanceDetail(id);
    setDetail(d);
    setLoadingDetail(false);
  }

  async function doCancel() {
    if (!cancelTarget) return;
    setBusy(true);
    const res = await cancelAdvance(cancelTarget.id, cancelReason.trim() || undefined);
    setBusy(false);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    toast.success("Advance cancelled.");
    setCancelTarget(null);
    setCancelReason("");
    router.refresh();
  }

  async function doClose() {
    if (!closeTarget) return;
    setBusy(true);
    const res = await closeAdvance(closeTarget.id);
    setBusy(false);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    toast.success("Advance closed.");
    setCloseTarget(null);
    router.refresh();
  }

  function exportCsv() {
    const headers = [
      "Employee", "Emp code", "Amount", "Instalment", "Recovered",
      "Outstanding", "Status", "Starts", "Recoveries",
    ];
    const data = rows.map((r) => [
      r.employeeName, r.empCode, r.amount, r.monthlyInstallment, r.recovered,
      r.outstanding, r.status, startLabel(r), r.recoveryCount,
    ]);
    downloadCSV(`salary-advances-${istTodayKey()}.csv`, toCSV(headers, data));
  }

  // Status tabs and the search box only narrow what is drawn; the export and
  // the page's totals always cover every advance.
  const [tab, setTab] = React.useState<"ALL" | "ACTIVE" | "CLOSED" | "CANCELLED">("ALL");
  const [q, setQ] = React.useState("");
  const needle = q.trim().toLowerCase();
  const count = (st: string) => rows.filter((r) => r.status === st).length;
  const shown = rows.filter(
    (r) =>
      (tab === "ALL" || r.status === tab) &&
      (!needle || r.employeeName.toLowerCase().includes(needle) || r.empCode.toLowerCase().includes(needle)),
  );

  return (
    <ListCard>
      <ListTabs label="Advances by status">
        <ListTab active={tab === "ALL"} onClick={() => setTab("ALL")} count={rows.length}>All</ListTab>
        <ListTab active={tab === "ACTIVE"} onClick={() => setTab("ACTIVE")} count={count("ACTIVE")}>Recovering</ListTab>
        <ListTab active={tab === "CLOSED"} onClick={() => setTab("CLOSED")} count={count("CLOSED")}>Settled</ListTab>
        <ListTab active={tab === "CANCELLED"} onClick={() => setTab("CANCELLED")} count={count("CANCELLED")}>Cancelled</ListTab>
      </ListTabs>
      <ListToolbar
        end={
          <button type="button" className={listToolClass()} onClick={exportCsv} disabled={rows.length === 0}>
            <Download className="size-4" aria-hidden /> Export CSV
          </button>
        }
      >
        <ListSearch value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search salary advances" aria-label="Search salary advances by employee" />
      </ListToolbar>

      {shown.length === 0 ? (
        <ListBody>
          <EmptyState
            icon={rows.length === 0 ? <HandCoins /> : <SearchX />}
            title={rows.length === 0 ? "No advances yet" : "No advance matches"}
            description={rows.length === 0
              ? "Record the first one with New advance. Its instalments are then taken from salary each month."
              : "Try another status, or clear the search box."}
          />
        </ListBody>
      ) : (
        <ListBody>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="text-right">Instalment</TableHead>
                <TableHead className="text-right">Recovered</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Starts</TableHead>
                <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <RowTitle lead={<Face name={r.employeeName} seed={r.empCode} />} sub={<span className="numeric">{r.empCode}</span>}>{r.employeeName}</RowTitle>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{inr(r.amount)}</TableCell>
                  <TableCell className="text-right tabular-nums">{inr(r.monthlyInstallment)}</TableCell>
                  <TableCell className="text-right tabular-nums">{inr(r.recovered)}</TableCell>
                  <TableCell className="text-right tabular-nums"><b>{inr(r.outstanding)}</b></TableCell>
                  <TableCell>
                    <StatusPill label={STATUS_LABEL[r.status] ?? r.status} hue={STATUS_HUE[r.status] ?? "slate"} size="xs" />
                  </TableCell>
                  <TableCell>{startLabel(r)}</TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${r.employeeName}'s advance`}>
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => openDetail(r.id)}>
                          <Eye className="size-4" /> View detail
                        </DropdownMenuItem>
                        {r.status === "ACTIVE" && (
                          <DropdownMenuItem onClick={() => setCancelTarget(r)}>
                            <Ban className="size-4" /> Cancel advance
                          </DropdownMenuItem>
                        )}
                        {r.status === "ACTIVE" && r.outstanding <= 0 && (
                          <DropdownMenuItem onClick={() => setCloseTarget(r)}>
                            <CheckCircle2 className="size-4" /> Close (settled)
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ListBody>
      )}
      <ListFooter>
        <span>Outstanding is the amount less what has been recovered. Instalments are taken when payroll is processed; this page does not post a recovery itself.</span>
      </ListFooter>

      {/* Detail dialog */}
      <Dialog open={detailId !== null} onOpenChange={(o) => !o && setDetailId(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Advance detail</DialogTitle>
          </DialogHeader>
          {loadingDetail ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground">
              <Loader2 className="size-5 animate-spin" />
            </div>
          ) : detail ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-medium">{detail.employeeName}</div>
                  <div className="text-detail text-muted-foreground">{detail.empCode}</div>
                </div>
                <StatusPill label={STATUS_LABEL[detail.status] ?? detail.status} hue={STATUS_HUE[detail.status] ?? "slate"} size="sm" />
              </div>
              <div className="grid grid-cols-2 gap-3 text-body">
                <Field label="Amount" value={inr(detail.amount)} />
                <Field label="Monthly instalment" value={inr(detail.monthlyInstallment)} />
                <Field label="Recovered" value={inr(detail.recovered)} />
                <Field label="Outstanding" value={inr(detail.outstanding)} strong />
                <Field label="Recovery starts" value={startLabel(detail)} />
                <Field label="Recoveries" value={String(detail.recoveryCount)} />
              </div>
              {detail.reason && (
                <div className="text-body">
                  <div className={LOOK_LABEL}>Reason</div>
                  <div>{detail.reason}</div>
                </div>
              )}
              <div>
                <div className={`${LOOK_LABEL} mb-1.5`}>
                  Recovery history
                </div>
                {detail.recoveries.length === 0 ? (
                  <p className="text-detail text-muted-foreground">
                    No instalments recovered yet. Instalments are deducted automatically when
                    payroll is processed.
                  </p>
                ) : (
                  <div className="rounded-lg border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Run</TableHead>
                          <TableHead className="text-right">Amount</TableHead>
                          <TableHead>Date</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {detail.recoveries.map((rec) => (
                          <TableRow key={rec.id}>
                            <TableCell className="font-mono text-detail">{rec.runId}</TableCell>
                            <TableCell className="text-right tabular-nums">{inr(rec.amount)}</TableCell>
                            <TableCell className="text-detail text-muted-foreground">
                              {new Date(rec.createdAt).toLocaleDateString("en-IN", { timeZone: INDIA_TZ })}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">Advance not found.</p>
          )}
        </DialogContent>
      </Dialog>

      {/* Cancel dialog (with optional reason) */}
      <Dialog open={cancelTarget !== null} onOpenChange={(o) => { if (!o) { setCancelTarget(null); setCancelReason(""); } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel advance</DialogTitle>
          </DialogHeader>
          <p className="text-body text-muted-foreground">
            Cancelling stops future recovery of {cancelTarget ? cancelTarget.employeeName : "this employee"}’s
            advance. Instalments already recovered are kept.
          </p>
          <div className="space-y-1.5 py-1">
            <Label className="text-detail">Reason (optional)</Label>
            <Textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} rows={2} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelTarget(null)} disabled={busy}>
              Keep advance
            </Button>
            <Button variant="destructive" onClick={doCancel} disabled={busy} className="gap-1.5">
              {busy && <Loader2 className="size-4 animate-spin" />} Cancel advance
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Close confirm */}
      <AlertDialog open={closeTarget !== null} onOpenChange={(o) => !o && setCloseTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Close this advance?</AlertDialogTitle>
            <AlertDialogDescription>
              The advance is fully recovered. Closing marks it settled and removes it from the
              active outstanding total.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep open</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); doClose(); }} disabled={busy}>
              {busy && <Loader2 className="mr-1.5 size-4 animate-spin" />} Close advance
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ListCard>
  );
}

function Field({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <div className={LOOK_LABEL}>{label}</div>
      <div className={strong ? "font-semibold tabular-nums" : "tabular-nums"}>{value}</div>
    </div>
  );
}
