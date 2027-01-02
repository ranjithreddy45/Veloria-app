"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, MoreHorizontal, Pencil, Ban, Loader2, Layers, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { istTodayKey } from "@/lib/india-time";
import {
  cancelArrear, updateArrear,
  type ArrearListRow, type ArrearEmployeeOption,
} from "@/actions/hr-arrear.actions";
import { ArrearFormFields, type ArrearFormState } from "./arrear-form";
import {
  Face, ListBody, ListCard, ListFooter, ListSearch, ListTab, ListTabs, ListToolbar, listToolClass,
} from "@/components/ui/list-card";
import { EmptyState } from "@/components/ui/empty-state";

const MONTH_LABEL = [
  "", "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const STATUS_HUE: Record<string, Hue> = {
  PENDING: "amber",
  PAID: "emerald",
  CANCELLED: "slate",
};

const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

const periodLabel = (month: number | null, fy: string | null): string => {
  if (!fy && !month) return "—";
  const m = month ? MONTH_LABEL[month] ?? month : null;
  if (m && fy) return `${m} · FY ${fy}`;
  if (fy) return `FY ${fy}`;
  return String(m);
};

function rowToForm(r: ArrearListRow): ArrearFormState {
  return {
    employeeId: r.employeeId,
    name: r.name,
    amount: String(r.amount),
    forFy: r.forFy ?? "",
    forMonth: r.forMonth ? String(r.forMonth) : "",
    payFy: r.payFy,
    payMonth: String(r.payMonth),
    taxable: r.taxable,
    pfApplicable: r.pfApplicable,
    esiApplicable: r.esiApplicable,
    ptApplicable: r.ptApplicable,
    reason: r.reason ?? "",
  };
}

export function ArrearsTable({
  rows,
  employees,
}: {
  rows: ArrearListRow[];
  employees: ArrearEmployeeOption[];
}) {
  const router = useRouter();

  const [editTarget, setEditTarget] = React.useState<ArrearListRow | null>(null);
  const [form, setForm] = React.useState<ArrearFormState | null>(null);
  const [cancelTarget, setCancelTarget] = React.useState<ArrearListRow | null>(null);
  const [busy, setBusy] = React.useState(false);

  function openEdit(r: ArrearListRow) {
    setEditTarget(r);
    setForm(rowToForm(r));
  }

  function set<K extends keyof ArrearFormState>(key: K, value: ArrearFormState[K]) {
    setForm((f) => (f ? { ...f, [key]: value } : f));
  }

  async function doUpdate() {
    if (!editTarget || !form) return;
    if (!form.employeeId) {
      toast.error("Select an employee.");
      return;
    }
    setBusy(true);
    const res = await updateArrear(editTarget.id, {
      employeeId: form.employeeId,
      name: form.name.trim(),
      amount: Number(form.amount),
      forFy: form.forFy || undefined,
      forMonth: form.forMonth ? Number(form.forMonth) : undefined,
      payFy: form.payFy,
      payMonth: Number(form.payMonth),
      taxable: form.taxable,
      pfApplicable: form.pfApplicable,
      esiApplicable: form.esiApplicable,
      ptApplicable: form.ptApplicable,
      reason: form.reason.trim() || undefined,
    });
    setBusy(false);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    toast.success("Arrear updated.");
    setEditTarget(null);
    setForm(null);
    router.refresh();
  }

  async function doCancel() {
    if (!cancelTarget) return;
    setBusy(true);
    const res = await cancelArrear(cancelTarget.id);
    setBusy(false);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    toast.success("Arrear cancelled.");
    setCancelTarget(null);
    router.refresh();
  }

  function exportCsv() {
    const headers = [
      "Employee", "Emp code", "Arrear", "Amount", "For period", "Pay period",
      "Taxable", "PF", "ESI", "PT", "Status", "Run",
    ];
    const data = rows.map((r) => [
      r.employeeName, r.empCode, r.name, r.amount,
      periodLabel(r.forMonth, r.forFy), periodLabel(r.payMonth, r.payFy),
      r.taxable ? "Yes" : "No", r.pfApplicable ? "Yes" : "No",
      r.esiApplicable ? "Yes" : "No", r.ptApplicable ? "Yes" : "No",
      r.status, r.runId ?? "",
    ]);
    downloadCSV(`salary-arrears-${istTodayKey()}.csv`, toCSV(headers, data));
  }

  // Status tabs and the search box only narrow what is drawn; the export
  // always covers every arrear.
  const [tab, setTab] = React.useState<"ALL" | "PENDING" | "PAID" | "CANCELLED">("ALL");
  const [q, setQ] = React.useState("");
  const needle = q.trim().toLowerCase();
  const count = (st: string) => rows.filter((r) => r.status === st).length;
  const shown = rows.filter(
    (r) =>
      (tab === "ALL" || r.status === tab) &&
      (!needle ||
        r.employeeName.toLowerCase().includes(needle) ||
        r.empCode.toLowerCase().includes(needle) ||
        r.name.toLowerCase().includes(needle)),
  );

  return (
    <ListCard>
      <ListTabs label="Arrears by status">
        <ListTab active={tab === "ALL"} onClick={() => setTab("ALL")} count={rows.length}>All</ListTab>
        <ListTab active={tab === "PENDING"} onClick={() => setTab("PENDING")} count={count("PENDING")}>Pending</ListTab>
        <ListTab active={tab === "PAID"} onClick={() => setTab("PAID")} count={count("PAID")}>Paid</ListTab>
        <ListTab active={tab === "CANCELLED"} onClick={() => setTab("CANCELLED")} count={count("CANCELLED")}>Cancelled</ListTab>
      </ListTabs>
      <ListToolbar
        end={
          <button type="button" className={listToolClass()} onClick={exportCsv} disabled={rows.length === 0}>
            <Download className="size-4" aria-hidden /> Export CSV
          </button>
        }
      >
        <ListSearch value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search arrears" aria-label="Search arrears by employee or name" />
      </ListToolbar>

      {shown.length === 0 ? (
        <ListBody>
          <EmptyState
            icon={rows.length === 0 ? <Layers /> : <SearchX />}
            title={rows.length === 0 ? "No arrears yet" : "No arrear matches"}
            description={rows.length === 0
              ? "Record the first one with New arrear. It is paid by the payroll run for its pay month."
              : "Try another status, or clear the search box."}
          />
        </ListBody>
      ) : (
        <ListBody>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Arrear</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>For</TableHead>
                <TableHead>Pay in</TableHead>
                <TableHead>Statutory</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <RowTitle lead={<Face name={r.employeeName} seed={r.employeeId} />} sub={<span className="numeric">{r.empCode}</span>}>{r.employeeName}</RowTitle>
                  </TableCell>
                  <TableCell className="max-w-[180px]">
                    <div className="truncate">{r.name}</div>
                    {r.taxable ? null : (
                      <div className="text-meta text-muted-foreground">Non-taxable</div>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums"><b>{inr(r.amount)}</b></TableCell>
                  <TableCell>{periodLabel(r.forMonth, r.forFy)}</TableCell>
                  <TableCell>{periodLabel(r.payMonth, r.payFy)}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {r.pfApplicable && <StatusPill label="PF" hue="indigo" size="xs" noDot />}
                      {r.esiApplicable && <StatusPill label="ESI" hue="cyan" size="xs" noDot />}
                      {r.ptApplicable && <StatusPill label="PT" hue="violet" size="xs" noDot />}
                      {!r.pfApplicable && !r.esiApplicable && !r.ptApplicable && (
                        <span className="text-detail text-muted-foreground">—</span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusPill label={r.status} hue={STATUS_HUE[r.status] ?? "slate"} size="xs" />
                  </TableCell>
                  <TableCell>
                    {r.status === "PENDING" ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${r.name}`}>
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openEdit(r)}>
                            <Pencil className="size-4" /> Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setCancelTarget(r)}>
                            <Ban className="size-4" /> Cancel arrear
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      <span className="pl-2 text-meta text-muted-foreground">Locked</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ListBody>
      )}
      <ListFooter>
        <span>For a back-dated hike, a missed component or a correction. The export always holds every arrear.</span>
      </ListFooter>

      {/* Edit dialog (PENDING only) */}
      <Dialog
        open={editTarget !== null}
        onOpenChange={(o) => { if (!o) { setEditTarget(null); setForm(null); } }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit arrear</DialogTitle>
          </DialogHeader>
          {form && (
            <ArrearFormFields state={form} set={set} employees={employees} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTarget(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={doUpdate} disabled={busy} className="gap-1.5">
              {busy && <Loader2 className="size-4 animate-spin" />} Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancel confirm (PENDING only) */}
      <AlertDialog open={cancelTarget !== null} onOpenChange={(o) => !o && setCancelTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this arrear?</AlertDialogTitle>
            <AlertDialogDescription>
              {cancelTarget
                ? `${cancelTarget.name} (${inr(cancelTarget.amount)}) for ${cancelTarget.employeeName} will be marked cancelled and will not be paid by any payroll run.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep arrear</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); doCancel(); }} disabled={busy}>
              {busy && <Loader2 className="mr-1.5 size-4 animate-spin" />} Cancel arrear
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ListCard>
  );
}
