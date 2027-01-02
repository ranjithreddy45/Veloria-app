"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { toast } from "sonner";
import { CheckCircle2Icon, XCircleIcon, Loader2Icon, ReceiptTextIcon, PencilIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  RowTitle,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { approveVendorBill, cancelVendorBill, setVendorBillDueDate, updateVendorBill } from "@/actions/vendor-bill.actions";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { Face, ListBody, ListCard, ListFooter, ListTab, ListTabs } from "@/components/ui/list-card";
import { istWallClock } from "@/lib/india-time";

// ============================================================
// Types
// ============================================================

export type BillRow = {
  id: string;
  billNumber: string;
  vendorId: string;
  vendorName: string;
  bookingId: string | null;
  description: string | null;
  amount: number;
  expenseCode: string;
  status: string;
  effectiveStatus: "DRAFT" | "APPROVED" | "PARTIALLY_PAID" | "PAID" | "CANCELLED";
  /** null when moneyHidden: only the MD and Finance see what was paid. */
  paid: number | null;
  outstanding: number | null;
  moneyHidden?: boolean;
  accrued: boolean;
  notes: string | null;
  approvedAt: string | Date | null;
  createdAt: string | Date;
  /** "QUOTATION" when raised from a booked quote — its amount follows the quote. */
  source?: string | null;
  /** finance-ops step 3: the day the vendor must be paid (YYYY-MM-DD), or null. */
  dueDate?: string | null;
  defaultDueDate?: string | null;
};

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

// ============================================================
// Presentation maps
// ============================================================

const STATUS_HUE: Record<BillRow["effectiveStatus"], Hue> = {
  DRAFT: "slate",
  APPROVED: "blue",
  PARTIALLY_PAID: "amber",
  PAID: "emerald",
  CANCELLED: "rose",
};

const STATUS_LABEL: Record<BillRow["effectiveStatus"], string> = {
  DRAFT: "Draft",
  APPROVED: "Approved",
  PARTIALLY_PAID: "Partially paid",
  PAID: "Paid",
  CANCELLED: "Cancelled",
};

const EXPENSE_LABEL: Record<string, string> = {
  "5010": "Catering",
  "5020": "Décor",
  "5030": "Staffing",
  "5040": "AV",
  "5230": "Procurement",
};

const FILTERS: { value: string; label: string }[] = [
  { value: "ALL", label: "All statuses" },
  { value: "DRAFT", label: "Draft" },
  { value: "APPROVED", label: "Approved" },
  { value: "PARTIALLY_PAID", label: "Partially paid" },
  { value: "PAID", label: "Paid" },
  { value: "CANCELLED", label: "Cancelled" },
];

// ============================================================
// Edit dialog (DRAFT only)
// ============================================================

const EXPENSE_OPTIONS: { value: string; label: string }[] = [
  { value: "5010", label: "Catering (5010)" },
  { value: "5020", label: "Décor (5020)" },
  { value: "5030", label: "Staffing (5030)" },
  { value: "5040", label: "AV (5040)" },
  { value: "5230", label: "Procurement (5230)" },
];

function EditBillDialog({ bill }: { bill: BillRow }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const [amount, setAmount] = React.useState(String(bill.amount));
  const [description, setDescription] = React.useState(bill.description ?? "");
  const [expenseCode, setExpenseCode] = React.useState(bill.expenseCode);
  const [notes, setNotes] = React.useState(bill.notes ?? "");

  // Re-seed the fields whenever the dialog is (re)opened so edits start from truth.
  React.useEffect(() => {
    if (open) {
      setAmount(String(bill.amount));
      setDescription(bill.description ?? "");
      setExpenseCode(bill.expenseCode);
      setNotes(bill.notes ?? "");
    }
  }, [open, bill]);

  function onSave() {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error("Bill amount must be greater than zero.");
      return;
    }
    startTransition(async () => {
      const res = await updateVendorBill(bill.id, {
        amount: amt,
        description,
        expenseCode,
        notes,
      });
      if (res.success) {
        toast.success("Bill updated");
        setOpen(false);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          className="h-8 gap-1.5 text-muted-foreground hover:text-foreground"
        >
          <PencilIcon className="size-3.5" />
          Edit
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit bill {bill.billNumber}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="edit-bill-amount">Amount</Label>
            <Input
              id="edit-bill-amount"
              type="number"
              step="0.01"
              min="0"
              value={amount}
              disabled={bill.source === "QUOTATION"}
              onChange={(e) => setAmount(e.target.value)}
            />
            {bill.source === "QUOTATION" && (
              <p className="text-xs text-muted-foreground">
                Raised from a quotation — the amount follows the quote&apos;s vendor cost. Revise the quotation to change it.
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-bill-expense">Expense account</Label>
            <Select value={expenseCode} onValueChange={setExpenseCode}>
              <SelectTrigger id="edit-bill-expense" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EXPENSE_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-bill-description">Description</Label>
            <Input
              id="edit-bill-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief description"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-bill-notes">Notes</Label>
            <Textarea
              id="edit-bill-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Any additional notes..."
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onSave} disabled={pending}>
            {pending && <Loader2Icon className="mr-2 size-4 animate-spin" />}
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================
// Row action buttons (DRAFT only)
// ============================================================

function DraftActions({ bill }: { bill: BillRow }) {
  const router = useRouter();
  const id = bill.id;
  const [pending, startTransition] = React.useTransition();
  const [action, setAction] = React.useState<"approve" | "cancel" | null>(null);

  function onApprove() {
    setAction("approve");
    startTransition(async () => {
      const res = await approveVendorBill(id);
      if (res.success) {
        toast.success(`Bill accrued to the GL · entry ${res.data.entryNo}`);
        router.refresh();
      } else {
        toast.error(res.error);
      }
      setAction(null);
    });
  }

  function onCancel() {
    setAction("cancel");
    startTransition(async () => {
      const res = await cancelVendorBill(id);
      if (res.success) {
        toast.success("Bill cancelled");
        router.refresh();
      } else {
        toast.error(res.error);
      }
      setAction(null);
    });
  }

  return (
    <div className="flex items-center justify-end gap-2">
      <EditBillDialog bill={bill} />
      <Button
        size="sm"
        variant="outline"
        className="h-8 gap-1.5 border-success/25 text-success hover:bg-success/10 hover:text-success"
        disabled={pending}
        onClick={onApprove}
      >
        {pending && action === "approve" ? (
          <Loader2Icon className="size-3.5 animate-spin" />
        ) : (
          <CheckCircle2Icon className="size-3.5" />
        )}
        Approve
      </Button>
      {/*
        A quotation bill follows its quote: cancelling it here would only see it
        raised again on the next quote edit or Refresh. It is cancelled by
        removing / changing the line on the quote (or when the booking is
        cancelled) — the server refuses it too.
      */}
      {bill.source !== "QUOTATION" && (
        <Button
          size="sm"
          variant="ghost"
          className="h-8 gap-1.5 text-muted-foreground hover:text-destructive"
          disabled={pending}
          onClick={onCancel}
        >
          {pending && action === "cancel" ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <XCircleIcon className="size-3.5" />
          )}
          Cancel
        </Button>
      )}
    </div>
  );
}

// ============================================================
// BillsTable
// ============================================================

// ============================================================
// Due date (finance-ops step 3; shown only while Finance controls are on)
// ============================================================

function DueDateCell({ bill }: { bill: BillRow }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [day, setDay] = React.useState(bill.dueDate ?? "");
  const [pending, startTransition] = React.useTransition();
  const shown = bill.dueDate ?? bill.defaultDueDate ?? null;
  const label = shown ? format(new Date(`${shown}T00:00:00`), "dd MMM yyyy") : "Not set";
  const hint = !bill.dueDate && bill.defaultDueDate ? "7 days after approval" : null;
  const editable = bill.effectiveStatus !== "CANCELLED" && bill.effectiveStatus !== "PAID";

  function save(next: string | null) {
    startTransition(async () => {
      const res = await setVendorBillDueDate(bill.id, next);
      if (res.success) {
        toast.success(next ? "Due date saved" : "Due date cleared");
        setOpen(false);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  if (!editable) return <span className="numeric text-detail text-muted-foreground">{shown ? label : "--"}</span>;
  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (v) setDay(bill.dueDate ?? ""); }}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" className="h-auto min-h-8 flex-col items-start gap-0 px-2 py-1 numeric text-detail">
          <span>{label}</span>
          {hint && <span className="text-meta font-normal text-muted-foreground">{hint}</span>}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Due date for {bill.billNumber}</DialogTitle>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor={`due-${bill.id}`}>Pay the vendor by</Label>
          <Input id={`due-${bill.id}`} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          <p className="text-meta text-muted-foreground">Finance is reminded 3 days before. The MD hears about it 1 day before if it is not in a payment run. With no date, an approved bill is due 7 days after approval.</p>
        </div>
        <DialogFooter>
          {bill.dueDate && (
            <Button variant="outline" disabled={pending} onClick={() => save(null)}>
              Clear the date
            </Button>
          )}
          <Button disabled={pending || !day} onClick={() => save(day)}>
            {pending && <Loader2Icon className="mr-2 size-4 animate-spin" />}
            Save the date
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function BillsTable({ data, showDueDate = false }: { data: BillRow[]; showDueDate?: boolean }) {
  const [status, setStatus] = useRememberedState("bills-table:status", "ALL", {
    accept: (v) => FILTERS.some((f) => f.value === v),
  });

  const rows = React.useMemo(
    () => (status === "ALL" ? data : data.filter((b) => b.effectiveStatus === status)),
    [data, status]
  );

  return (
    /* One list card: the status tabs, the rows, then the count. */
    <ListCard>
      <ListTabs label="Bills by status">
        {FILTERS.map((f) => (
          <ListTab
            key={f.value}
            active={status === f.value}
            count={f.value === "ALL" ? data.length : data.filter((b) => b.effectiveStatus === f.value).length}
            onClick={() => setStatus(f.value)}
          >
            {f.value === "ALL" ? "All" : f.label}
          </ListTab>
        ))}
      </ListTabs>

      <ListBody>
        {rows.length === 0 ? (
          <EmptyState
            icon={<ReceiptTextIcon className="size-5" />}
            title={status === "ALL" ? "No vendor bills yet" : "No bills match this filter"}
            description={
              status === "ALL"
                ? "Use New bill above to record what a vendor is owed, from an agreed vendor line or by hand."
                : "Try a different status tab above."
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vendor · bill</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Expense a/c</TableHead>
                <TableHead>Created</TableHead>
                {showDueDate && <TableHead>Pay by</TableHead>}
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((b) => (
                <TableRow key={b.id}>
                  {/* The vendor over the bill number and what the bill is for (they were two columns). */}
                  <TableCell title={b.description ?? undefined}>
                    <RowTitle
                      lead={<Face name={b.vendorName} />}
                      sub={
                        <>
                          <span className="numeric">{b.billNumber}</span>
                          {b.description ? ` · ${b.description}` : ""}
                        </>
                      }
                    >
                      {b.vendorName}
                    </RowTitle>
                  </TableCell>
                  <TableCell className="numeric text-right font-semibold text-foreground">
                    {inr.format(b.amount)}
                  </TableCell>
                  <TableCell className="numeric text-right text-success">
                    {b.paid == null ? <span className="text-xs text-muted-foreground">Hidden</span> : inr.format(b.paid)}
                  </TableCell>
                  <TableCell className="numeric text-right font-semibold">
                    {b.outstanding == null ? (
                      <span className="text-xs font-normal text-muted-foreground">Hidden</span>
                    ) : b.outstanding > 0 ? (
                      <span className="text-destructive">
                        {inr.format(b.outstanding)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">{inr.format(0)}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <StatusPill
                      label={STATUS_LABEL[b.effectiveStatus]}
                      hue={STATUS_HUE[b.effectiveStatus]}
                      size="xs"
                    />
                  </TableCell>
                  <TableCell>
                    <span className="text-xs text-muted-foreground">
                      {EXPENSE_LABEL[b.expenseCode] ?? b.expenseCode}
                      <span className="ml-1 numeric opacity-60">{b.expenseCode}</span>
                    </span>
                  </TableCell>
                  <TableCell className="numeric text-detail text-muted-foreground">
                    {format(istWallClock(b.createdAt), "dd MMM yyyy")}
                  </TableCell>
                  {showDueDate && (
                    <TableCell>
                      <DueDateCell bill={b} />
                    </TableCell>
                  )}
                  <TableCell className="text-right">
                    {b.effectiveStatus === "DRAFT" ? (
                      <DraftActions bill={b} />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </ListBody>
      <ListFooter>
        <span className="numeric">
          {rows.length} bill{rows.length === 1 ? "" : "s"}
        </span>
      </ListFooter>
    </ListCard>
  );
}
