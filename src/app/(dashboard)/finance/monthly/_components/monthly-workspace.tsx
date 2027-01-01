"use client";

// ============================================================
// Monthly Transactions — the client half of /finance/monthly.
// Month picker, summary tiles, bank statements (upload / view / remove),
// vendor payments made in the month, open vendor balances at month end and
// the customer money that came in. Data: getMonthlyTransactions (server).
// ============================================================

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight, Eye, FileText, Landmark, Loader2,
  Scale, Trash2, Upload, Wallet, Download, AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { FileUpload } from "@/components/ui/file-upload";
import { StatusPill } from "@/components/shared/status-pill";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  VENDOR_PAYMENT_STATUS_HUE, VENDOR_PAYMENT_STATUS_LABEL,
} from "@/lib/finance/vendor-payment-status";
import { deleteBankStatement, uploadBankStatement, type MonthlyData, type MonthlyStatementRow } from "@/actions/finance-monthly.actions";
import {
  CLIENT_MAX_STATEMENT_MB, STATEMENT_ACCEPT, formatDayKey, formatFileSize, formatRupees, monthLabel,
} from "../_lib/monthly";
import { CARD_LOOK, HEAD_BUTTONS } from "@/app/(dashboard)/finance/_lib/look";

const OTHER_BANK = "__other";

const istDateTime = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
});

function hrefFor(key: string) {
  return `/finance/monthly?m=${key}`;
}

export function MonthlyWorkspace({ data }: { data: MonthlyData }) {
  const { totals, bankLines } = data;
  return (
    <div className="space-y-6">
      <MonthPicker monthKey={data.monthKey} currentKey={data.currentKey} prevKey={data.prevKey} nextKey={data.nextKey} />

      {data.truncated && (
        <div className="flex items-start gap-2 rounded-[17px] border border-amber-300/60 bg-amber-50 px-5 py-3 text-[13px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          This month has more rows than the page can show at once, so some lists are cut short. The totals cover only the rows shown.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile
          label="Money in"
          value={formatRupees(totals.moneyIn)}
          accent="emerald"
          icon={<ArrowDownLeft className="size-4" />}
          sub={`${data.receipts.length} customer payment${data.receipts.length === 1 ? "" : "s"}${totals.refundsOut > 0 ? ` · ${formatRupees(totals.refundsOut)} refunded` : ""}`}
        />
        <StatTile
          label="Paid to vendors"
          value={formatRupees(totals.vendorOut)}
          accent="amber"
          icon={<ArrowUpRight className="size-4" />}
          sub={`${data.vendorPayments.length} payment${data.vendorPayments.length === 1 ? "" : "s"}`}
        />
        <StatTile
          label="Bank lines"
          value={bankLines.count > 0 ? `${formatRupees(bankLines.credits)} in` : "None"}
          accent="blue"
          icon={<Landmark className="size-4" />}
          sub={bankLines.count > 0 ? `${formatRupees(bankLines.debits)} out · ${bankLines.count} imported lines` : "No statement lines imported for this month"}
        />
        <StatTile
          label="Net"
          value={formatRupees(totals.net)}
          accent={totals.net >= 0 ? "teal" : "rose"}
          icon={<Scale className="size-4" />}
          sub="Money in − refunds − vendor payments"
        />
      </div>

      <StatementsSection data={data} />
      <VendorPaymentsSection data={data} />
      <OpenBillsSection data={data} />
      <ReceiptsSection data={data} />
    </div>
  );
}

// ------------------------------------------------------------
// Month picker
// ------------------------------------------------------------

function MonthPicker({ monthKey, currentKey, prevKey, nextKey }: { monthKey: string; currentKey: string; prevKey: string; nextKey: string | null }) {
  const router = useRouter();
  return (
    <div className={`flex flex-wrap items-center gap-2 ${HEAD_BUTTONS}`}>
      <Button asChild variant="outline" size="icon-sm" aria-label={`Previous month, ${monthLabel(prevKey)}`}>
        <Link href={hrefFor(prevKey)}><ChevronLeft className="size-4" /></Link>
      </Button>
      <div className="min-w-36 text-center text-[15.5px] font-bold tracking-[-0.01em] text-foreground">{monthLabel(monthKey)}</div>
      {nextKey ? (
        <Button asChild variant="outline" size="icon-sm" aria-label={`Next month, ${monthLabel(nextKey)}`}>
          <Link href={hrefFor(nextKey)}><ChevronRight className="size-4" /></Link>
        </Button>
      ) : (
        <Button variant="outline" size="icon-sm" disabled aria-label="Next month (not started yet)">
          <ChevronRight className="size-4" />
        </Button>
      )}
      <Input
        type="month"
        aria-label="Jump to a month"
        className="h-10 w-44 rounded-[10px] bg-card"
        value={monthKey}
        min="2000-01"
        max={currentKey}
        onChange={(e) => {
          if (/^\d{4}-\d{2}$/.test(e.target.value)) router.push(hrefFor(e.target.value));
        }}
      />
    </div>
  );
}

// ------------------------------------------------------------
// Bank statements
// ------------------------------------------------------------

function StatementsSection({ data }: { data: MonthlyData }) {
  const router = useRouter();
  const [uploadOpen, setUploadOpen] = React.useState(false);
  const [confirm, setConfirm] = React.useState<MonthlyStatementRow | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  async function remove() {
    if (!confirm) return;
    setDeleting(true);
    try {
      const res = await deleteBankStatement(confirm.id);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success("Statement removed.");
      setConfirm(null);
      router.refresh();
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Card className={CARD_LOOK}>
      <CardHeader className={`flex flex-row flex-wrap items-center justify-between gap-2 pb-2 ${HEAD_BUTTONS}`}>
        <CardTitle className="text-base">Bank statements</CardTitle>
        {data.canManage && (
          <Button size="sm" onClick={() => setUploadOpen(true)}>
            <Upload className="size-4" /> Upload statement
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3 px-0">
        {data.missingAccounts.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 px-6 text-sm">
            <span className="font-medium text-amber-700 dark:text-amber-300">Missing:</span>
            {data.missingAccounts.map((a) => (
              <StatusPill key={a.id} label={a.name} hue="amber" size="xs" />
            ))}
          </div>
        )}
        {data.statements.length === 0 ? (
          <EmptyState
            icon={<FileText className="size-5" />}
            title={`No statements for ${data.monthLabel} yet`}
            description={data.canManage ? "Upload each bank's statement for the month so the books can be checked against it." : "Finance hasn't uploaded a statement for this month yet."}
            className="py-10"
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Bank</TableHead>
                <TableHead>File</TableHead>
                <TableHead className="text-right">Opening</TableHead>
                <TableHead className="text-right">Closing</TableHead>
                <TableHead>Uploaded</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.statements.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="text-sm font-medium">{s.bankName}</TableCell>
                  <TableCell className="max-w-[260px] text-sm">
                    <div className="truncate" title={s.fileName}>{s.fileName}</div>
                    <div className="text-meta text-muted-foreground">
                      {formatFileSize(s.sizeBytes)}
                      {s.importedTxnCount !== null && ` · ${s.importedTxnCount} line${s.importedTxnCount === 1 ? "" : "s"} imported`}
                      {s.notes && ` · ${s.notes}`}
                    </div>
                  </TableCell>
                  <TableCell className="numeric text-right">{s.openingBalance === null ? "—" : formatRupees(s.openingBalance)}</TableCell>
                  <TableCell className="numeric text-right">{s.closingBalance === null ? "—" : formatRupees(s.closingBalance)}</TableCell>
                  <TableCell className="text-sm">
                    <div>{s.uploadedBy}</div>
                    <div className="text-meta text-muted-foreground">{istDateTime.format(new Date(s.uploadedAt))}</div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button asChild size="sm" variant="ghost">
                        <a href={`/api/finance/monthly/statements/${s.id}`} target="_blank" rel="noopener noreferrer">
                          <Eye className="size-3.5" /> View
                        </a>
                      </Button>
                      <Button asChild size="icon-sm" variant="ghost" aria-label={`Download ${s.fileName}`}>
                        <a href={`/api/finance/monthly/statements/${s.id}?download=1`} download>
                          <Download className="size-3.5" />
                        </a>
                      </Button>
                      {data.canManage && (
                        <Button size="icon-sm" variant="ghost" aria-label={`Remove ${s.fileName}`} onClick={() => setConfirm(s)}>
                          <Trash2 className="size-3.5 text-destructive" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      {/* Mounted only while open, so every upload starts from a clean form. */}
      {data.canManage && uploadOpen && (
        <UploadStatementDialog
          open={uploadOpen}
          onOpenChange={setUploadOpen}
          monthKey={data.monthKey}
          accounts={data.accounts}
          onDone={() => router.refresh()}
        />
      )}

      <Dialog open={!!confirm} onOpenChange={(o) => !o && !deleting && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove this statement?</DialogTitle>
            <DialogDescription>
              {confirm ? `${confirm.bankName} · ${confirm.fileName}` : ""}. It will no longer show for {data.monthLabel}. Lines already imported into Bank &amp; Reconcile stay there.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setConfirm(null)}>Keep it</Button>
            <Button variant="destructive" disabled={deleting} onClick={remove}>
              {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />} Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function UploadStatementDialog({
  open, onOpenChange, monthKey, accounts, onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  monthKey: string;
  accounts: MonthlyData["accounts"];
  onDone: () => void;
}) {
  const hasAccounts = accounts.length > 0;
  const [bank, setBank] = React.useState<string>(hasAccounts ? accounts[0].id : OTHER_BANK);
  const [bankLabel, setBankLabel] = React.useState("");
  const [file, setFile] = React.useState<{ dataUrl: string; name: string; size: number } | null>(null);
  const [opening, setOpening] = React.useState("");
  const [closing, setClosing] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [importLines, setImportLines] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  const isOther = bank === OTHER_BANK;
  const isCsv = !!file && /\.csv$/i.test(file.name);
  const canImport = isCsv && !isOther;

  async function save() {
    if (!file) return toast.error("Pick the statement file first.");
    if (isOther && !bankLabel.trim()) return toast.error("Type the bank's name.");
    setSaving(true);
    try {
      const res = await uploadBankStatement({
        monthKey,
        bankAccountId: isOther ? null : bank,
        bankLabel: isOther ? bankLabel : null,
        fileName: file.name,
        dataUrl: file.dataUrl,
        openingBalance: opening,
        closingBalance: closing,
        notes,
        importLines: canImport && importLines,
      });
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success("Statement uploaded.", res.data.importNote ? { description: res.data.importNote } : undefined);
      onOpenChange(false);
      onDone();
    } catch {
      toast.error("The upload didn't go through. If the file is large, try a smaller copy.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Upload bank statement</DialogTitle>
          <DialogDescription>For {monthLabel(monthKey)}. PDF, CSV, Excel or a photo, up to {CLIENT_MAX_STATEMENT_MB} MB.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Bank</Label>
            {hasAccounts ? (
              <Select value={bank} onValueChange={setBank}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}{a.accountNo ? ` ••${a.accountNo}` : ""}{a.bankName ? ` · ${a.bankName}` : ""}
                    </SelectItem>
                  ))}
                  <SelectItem value={OTHER_BANK}>Another bank (type its name)</SelectItem>
                </SelectContent>
              </Select>
            ) : (
              <p className="text-meta text-muted-foreground">No bank accounts are set up in Bank &amp; Reconcile yet, so type the bank&apos;s name.</p>
            )}
            {isOther && (
              <Input value={bankLabel} maxLength={80} placeholder="e.g. HDFC current account" onChange={(e) => setBankLabel(e.target.value)} />
            )}
          </div>

          <div className="space-y-1.5">
            <Label>Statement file</Label>
            <div className="flex flex-wrap items-center gap-2">
              <FileUpload
                accept={STATEMENT_ACCEPT}
                maxMB={CLIENT_MAX_STATEMENT_MB}
                compressImages={false}
                label={file ? "Pick another file" : "Choose file"}
                onUploaded={(dataUrl, f) => setFile({ dataUrl, name: f.name, size: f.size })}
              />
              {file && (
                <span className="min-w-0 truncate text-sm" title={file.name}>
                  {file.name} <span className="text-muted-foreground">· {formatFileSize(file.size)}</span>
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="stmt-opening">Opening balance (optional)</Label>
              <Input id="stmt-opening" inputMode="decimal" className="numeric" placeholder="0.00" value={opening} onChange={(e) => setOpening(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="stmt-closing">Closing balance (optional)</Label>
              <Input id="stmt-closing" inputMode="decimal" className="numeric" placeholder="0.00" value={closing} onChange={(e) => setClosing(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="stmt-notes">Notes (optional)</Label>
            <Textarea id="stmt-notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          {canImport && (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={importLines} onCheckedChange={(v) => setImportLines(v === true)} className="mt-0.5" />
              <span>
                Also import lines into Bank &amp; Reconcile
                <span className="block text-meta text-muted-foreground">Lines already imported are skipped, so nothing is added twice.</span>
              </span>
            </label>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={saving || !file} onClick={save}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Upload
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------
// Vendor payments this month
// ------------------------------------------------------------

function VendorPaymentsSection({ data }: { data: MonthlyData }) {
  return (
    <Card className={CARD_LOOK}>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Vendor payments this month</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 px-0">
        {data.vendorPayments.length === 0 ? (
          <EmptyState icon={<Wallet className="size-5" />} title="No vendor payments" description={`Nothing was paid to vendors in ${data.monthLabel}.`} className="py-10" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Paid on</TableHead>
                <TableHead>Event</TableHead>
                <TableHead>Vendor</TableHead>
                <TableHead>Service</TableHead>
                <TableHead className="text-right">Amount paid</TableHead>
                <TableHead>Mode · UTR / ref</TableHead>
                <TableHead>Bill after this payment</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.vendorPayments.map((v) => (
                <TableRow key={v.id}>
                  <TableCell className="whitespace-nowrap text-sm">{formatDayKey(v.paidDay)}</TableCell>
                  <TableCell className="max-w-[200px] text-sm">
                    <div className="truncate" title={v.eventName ?? undefined}>{v.eventName ?? "—"}</div>
                    <div className="text-meta text-muted-foreground">
                      {[v.eventDay ? formatDayKey(v.eventDay) : null, v.clientName].filter(Boolean).join(" · ")}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm font-medium">{v.vendorName}</TableCell>
                  <TableCell className="max-w-[160px] truncate text-sm" title={v.service ?? undefined}>
                    {v.service ?? "—"}
                    {v.isAdvance && <Badge variant="outline" className="ml-1">Advance</Badge>}
                  </TableCell>
                  <TableCell className="numeric whitespace-nowrap text-right font-medium">{formatRupees(v.amount)}</TableCell>
                  <TableCell className="text-sm">
                    <div>{v.mode ?? "—"}</div>
                    {v.reference && <div className="max-w-[160px] truncate text-meta text-muted-foreground" title={v.reference}>{v.reference}</div>}
                  </TableCell>
                  <TableCell className="min-w-[220px] text-sm">
                    {v.billStatus && <StatusPill label={VENDOR_PAYMENT_STATUS_LABEL[v.billStatus]} hue={VENDOR_PAYMENT_STATUS_HUE[v.billStatus]} size="xs" />}
                    <div className="mt-0.5 text-meta text-muted-foreground">
                      {v.billNumber ? `${v.billNumber} · ` : ""}{v.billStatusLine}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {data.undatedPaidPayouts > 0 && (
          <p className="px-6 text-meta text-muted-foreground">
            {data.undatedPaidPayouts} paid vendor payout{data.undatedPaidPayouts === 1 ? " has" : "s have"} no payment date, so {data.undatedPaidPayouts === 1 ? "it isn't" : "they aren't"} counted in any month.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------
// Open vendor balances at month end
// ------------------------------------------------------------

function OpenBillsSection({ data }: { data: MonthlyData }) {
  const total = data.openBills.reduce((s, b) => s + b.outstandingAtMonthEnd, 0);
  return (
    <Card className={CARD_LOOK}>
      <CardHeader className={`flex flex-row flex-wrap items-center justify-between gap-2 pb-2 ${HEAD_BUTTONS}`}>
        <CardTitle className="text-base">Open vendor balances at month end</CardTitle>
        {data.openBills.length > 0 && (
          <span className="text-sm text-muted-foreground">
            {data.openBills.length} bill{data.openBills.length === 1 ? "" : "s"} · <span className="numeric font-semibold text-foreground">{formatRupees(total)}</span> outstanding
          </span>
        )}
      </CardHeader>
      <CardContent className="px-0">
        {data.openBills.length === 0 ? (
          <EmptyState icon={<Wallet className="size-5" />} title="Nothing outstanding" description={`Every vendor bill for events up to the end of ${data.monthLabel} was paid by then.`} className="py-10" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Vendor</TableHead>
                <TableHead>Service</TableHead>
                <TableHead className="text-right">Bill</TableHead>
                <TableHead className="text-right">Paid by month end</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.openBills.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="max-w-[200px] text-sm">
                    <div className="truncate" title={b.eventName ?? undefined}>{b.eventName ?? "—"}</div>
                    <div className="text-meta text-muted-foreground">{b.eventDay ? formatDayKey(b.eventDay) : "No event date"} · {b.billNumber}</div>
                  </TableCell>
                  <TableCell className="text-sm font-medium">{b.vendorName}</TableCell>
                  <TableCell className="max-w-[160px] truncate text-sm" title={b.service ?? undefined}>{b.service ?? "—"}</TableCell>
                  <TableCell className="numeric whitespace-nowrap text-right">{formatRupees(b.amount)}</TableCell>
                  <TableCell className="numeric whitespace-nowrap text-right">{formatRupees(b.paidByMonthEnd)}</TableCell>
                  <TableCell className="numeric whitespace-nowrap text-right font-medium text-warning">{formatRupees(b.outstandingAtMonthEnd)}</TableCell>
                  <TableCell className="text-sm">
                    <div className="flex flex-wrap items-center gap-1">
                      <StatusPill label={VENDOR_PAYMENT_STATUS_LABEL[b.status]} hue={VENDOR_PAYMENT_STATUS_HUE[b.status]} size="xs" />
                      {b.draft && <Badge variant="outline">Draft bill</Badge>}
                    </div>
                    {b.outstandingNow < b.outstandingAtMonthEnd - 0.004 && (
                      <div className="mt-0.5 text-meta text-muted-foreground">
                        {b.outstandingNow <= 0.004 ? "Fully paid since" : `${formatRupees(b.outstandingNow)} outstanding today`}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------
// Customer money in (and refunds out)
// ------------------------------------------------------------

function ReceiptsSection({ data }: { data: MonthlyData }) {
  const rows = [
    ...data.receipts.map((r) => ({ ...r, kind: "in" as const })),
    ...data.refunds.map((r) => ({ ...r, kind: "refund" as const })),
  ].sort((a, b) => a.day.localeCompare(b.day));
  return (
    <Card className={CARD_LOOK}>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Customer payments received</CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        {rows.length === 0 ? (
          <EmptyState icon={<ArrowDownLeft className="size-5" />} title="No customer payments" description={`No customer payment was received in ${data.monthLabel}.`} className="py-10" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Client</TableHead>
                <TableHead>Event</TableHead>
                <TableHead>Invoice · receipt</TableHead>
                <TableHead>Method</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={`${r.kind}-${r.id}`}>
                  <TableCell className="whitespace-nowrap text-sm">{formatDayKey(r.day)}</TableCell>
                  <TableCell className="text-sm font-medium">{r.clientName}</TableCell>
                  <TableCell className="max-w-[200px] truncate text-sm" title={r.eventName ?? undefined}>{r.eventName ?? "—"}</TableCell>
                  <TableCell className="text-sm">
                    <div>{r.invoiceNumber}</div>
                    {r.receiptNumber && <div className="text-meta text-muted-foreground">{r.receiptNumber}</div>}
                  </TableCell>
                  <TableCell className="text-sm">{r.method.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</TableCell>
                  <TableCell className={`numeric whitespace-nowrap text-right font-medium ${r.kind === "refund" ? "text-destructive" : "text-success"}`}>
                    {r.kind === "refund" ? `− ${formatRupees(r.amount)}` : formatRupees(r.amount)}
                    {r.kind === "refund" && <div className="text-meta font-normal text-muted-foreground">Refunded</div>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
