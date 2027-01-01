"use client";

// ============================================================
// Bank & Reconcile (Finance W4) — import a statement CSV, auto-match to posted
// GL entries on the bank account, and categorize the rest (which posts a JE and
// teaches a rule). API: finance-bank.actions.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Landmark, Upload, Wand2, Check, X, Loader2, Plus, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { SectionCard } from "@/components/ui/list-card";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, RowTitle } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
import { formatINR, formatDate } from "@/lib/utils";
import {
  createBankAccount, importBankCsv, autoMatchBank, setBankTxnStatus, categorizeBankTxn,
} from "@/actions/finance-bank.actions";
import { CARD_LOOK, PHONE_TAPS } from "@/app/(dashboard)/finance/_lib/look";
import { LOOK_ROW_NAME } from "@/lib/ui/workspace-look";

interface Acct { id: string; name: string; bankName: string | null; accountNo: string | null; gl: string; txnCount: number }
interface Txn { id: string; date: string; description: string; reference: string | null; debit: number; credit: number; status: string; matchedEntryId: string | null }
interface Summary { unmatched: number; matched: number; reconciled: number; ignored: number; statementBalance: number; glBalance: number }
interface AcctOpt { code: string; name: string; type: string }

// The design's pastel families: still open = blue, waiting for a yes = gold,
// cleared = teal, set aside = grey.
const STATUS_TONE: Record<string, "blue" | "gold" | "teal" | "grey"> = {
  UNMATCHED: "blue", MATCHED: "gold", RECONCILED: "teal", IGNORED: "grey",
};
const STATUS_WORD: Record<string, string> = {
  UNMATCHED: "Unmatched", MATCHED: "Matched", RECONCILED: "Reconciled", IGNORED: "Ignored",
};

type LineFilter = "all" | "open" | "cleared";
const LINE_FILTERS: { value: LineFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "cleared", label: "Cleared" },
];
/** A line is cleared once it is reconciled or set aside; until then it is open. */
const isCleared = (status: string) => status === "RECONCILED" || status === "IGNORED";

export function BankReconcile({
  canAdmin, accounts, activeId, txns, summary, suggestions, accountOptions,
}: {
  canAdmin: boolean;
  accounts: Acct[];
  activeId: string | null;
  txns: Txn[];
  summary: Summary;
  suggestions: Record<string, { code: string; name: string }>;
  accountOptions: AcctOpt[];
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [csv, setCsv] = React.useState("");
  const [show, setShow] = React.useState<LineFilter>("all");
  const [adding, setAdding] = React.useState(false);

  async function run<T>(key: string, fn: () => Promise<{ success: boolean; error?: string; data?: T }>, ok: (d?: T) => string) {
    setBusy(key);
    try {
      const res = await fn();
      if (!res.success) return toast.error(res.error);
      toast.success(ok(res.data));
      setCsv("");
      router.refresh();
    } finally { setBusy(null); }
  }

  // ---- No bank account yet ----
  if (accounts.length === 0) {
    return canAdmin ? <CreateAccount onCreate={(d) => run("create", () => createBankAccount(d), () => "Bank account added.")} busy={busy === "create"} /> : (
      <EmptyState icon={<Landmark className="size-5" />} title="No bank account set up" description="Ask an admin to add a bank account to start reconciling." />
    );
  }

  const active = accounts.find((a) => a.id === activeId) ?? accounts[0];
  const matched = txns.filter((t) => t.status === "MATCHED");
  const lineCount = summary.reconciled + summary.matched + summary.unmatched + summary.ignored;
  const clearedCount = summary.reconciled + summary.ignored;
  const reconciledPct = lineCount > 0 ? Math.round((clearedCount / lineCount) * 100) : 0;
  const diff = Math.round((summary.statementBalance - summary.glBalance) * 100) / 100;
  const shown = show === "all" ? txns : txns.filter((t) => (show === "cleared" ? isCleared(t.status) : !isCleared(t.status)));

  function readFile(file: File) {
    const reader = new FileReader();
    reader.onload = () => setCsv(String(reader.result ?? ""));
    reader.readAsText(file);
  }

  return (
    <div className="space-y-5">
      {/* Which account, and how far its statement is cleared. */}
      <SectionCard
        title="Statement reconciliation"
        description={`Ledger account ${active.gl}`}
        action={
          <>
            <Select value={active.id} onValueChange={(v) => router.push(`/finance/bank?account=${v}`)}>
              <SelectTrigger aria-label="Bank account" className="h-10 w-full min-w-0 sm:w-64"><SelectValue /></SelectTrigger>
              <SelectContent>
                {accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}{a.accountNo ? ` ••${a.accountNo}` : ""}</SelectItem>)}
              </SelectContent>
            </Select>
            {canAdmin && !adding && (
              <Button variant="outline" className="h-10" onClick={() => setAdding(true)}>
                <Plus className="size-4" /> Add account
              </Button>
            )}
          </>
        }
      >
        {/* The add form opens in the card's body: four fields do not fit beside the title. */}
        {canAdmin && adding && (
          <div className={`mb-5 space-y-3 rounded-[12px] border border-border p-4 ${PHONE_TAPS}`}>
            <p className={LOOK_ROW_NAME}>Add a bank account</p>
            <InlineForm onCancel={() => setAdding(false)} onCreate={(d) => run("create", () => createBankAccount(d), () => "Bank account added.")} busy={busy === "create"} />
          </div>
        )}
        <div className="flex items-baseline justify-between gap-3 text-[13px]">
          <span className="text-muted-foreground">
            {lineCount === 0 ? "No statement lines yet" : "Statement lines reconciled or ignored"}
          </span>
          <b className="whitespace-nowrap font-[650] tabular-nums text-foreground">
            {clearedCount.toLocaleString("en-IN")} of {lineCount.toLocaleString("en-IN")} cleared
          </b>
        </div>
        <div
          role="progressbar"
          aria-label="Statement lines cleared"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={reconciledPct}
          className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${reconciledPct}%` }} />
        </div>
      </SectionCard>

      <MetricStrip>
        {/* Every cell carries a quiet line, so the four stand level. */}
        <StatTile label="Statement balance" value={formatINR(summary.statementBalance)} sub="Per the bank statement" />
        <StatTile label="Ledger balance" value={formatINR(summary.glBalance)} sub="Per the general ledger (GL)" />
        <StatTile
          label="Difference"
          value={formatINR(diff)}
          trend={Math.abs(diff) < 0.01 ? { text: "Balances agree", tone: "neutral", intent: "good" } : { text: "Still to explain", tone: "neutral", intent: "bad" }}
        />
        <StatTile label="Reconciled" value={`${reconciledPct}%`} sub={`${summary.unmatched} unmatched · ${summary.matched} to confirm`} />
      </MetricStrip>

      {/* Import */}
      <SectionCard
        title="Import statement"
        description="Upload or paste a CSV with Date, Description, and Debit/Credit (or a signed Amount) columns. Duplicate rows are skipped automatically."
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input type="file" accept=".csv,text/csv" aria-label="Statement CSV file" className="min-h-10 max-w-full text-xs" onChange={(e) => { const f = e.target.files?.[0]; if (f) readFile(f); }} />
          </div>
          <Textarea aria-label="Statement CSV text" value={csv} onChange={(e) => setCsv(e.target.value)} rows={4} placeholder="Date,Narration,Debit,Credit,Ref&#10;01/04/2026,NEFT FROM ACME,,118000.00,UTR123" className="numeric text-xs" />
          <div className="flex flex-wrap gap-2">
            <Button className="h-10" disabled={!csv.trim() || busy === "import"} onClick={() => run("import", () => importBankCsv(active.id, csv), (d) => { const r = d as { imported: number; skipped: number; duplicates: number } | undefined; return `Imported ${r?.imported ?? 0} (${r?.duplicates ?? 0} dup, ${r?.skipped ?? 0} skipped).`; })}>
              {busy === "import" ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Import
            </Button>
            <Button className="h-10" variant="outline" disabled={busy === "match" || summary.unmatched === 0} onClick={() => run("match", () => autoMatchBank(active.id), (d) => `Auto-matched ${(d as { matched: number } | undefined)?.matched ?? 0}.`)}>
              {busy === "match" ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />} Auto-match
            </Button>
          </div>
        </div>
      </SectionCard>

      {/* Statement lines */}
      <SectionCard
        title="Statement lines"
        description={matched.length > 0 ? `${matched.length} auto-matched: review and confirm.` : undefined}
        action={txns.length > 0 ? <SegmentedControl ariaLabel="Show statement lines" options={LINE_FILTERS} value={show} onChange={setShow} /> : undefined}
        flush
      >
        {txns.length === 0 ? (
          <EmptyState icon={<Landmark className="size-5" />} title="No statement lines yet" description="Import a bank statement above to start matching it to the ledger." />
        ) : shown.length === 0 ? (
          <EmptyState icon={<Landmark className="size-5" />} title={show === "open" ? "Nothing left open" : "Nothing cleared yet"} description={show === "open" ? "Every line on this statement is reconciled or ignored." : "Confirm a matched line or categorize an unmatched one to clear it."} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Statement line</TableHead>
                <TableHead className="text-right">Out</TableHead>
                <TableHead className="text-right">In</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((t) => (
                <TableRow key={t.id}>
                  <TableCell title={t.description}>
                    <RowTitle sub={`${formatDate(t.date)}${t.reference ? ` · ${t.reference}` : ""}`}>{t.description}</RowTitle>
                  </TableCell>
                  <TableCell className="text-right numeric text-destructive">{t.debit > 0 ? formatINR(t.debit) : "—"}</TableCell>
                  <TableCell className="text-right numeric text-success">{t.credit > 0 ? formatINR(t.credit) : "—"}</TableCell>
                  <TableCell><Badge variant={STATUS_TONE[t.status] ?? "grey"} dot>{STATUS_WORD[t.status] ?? t.status.toLowerCase()}</Badge></TableCell>
                  <TableCell className="text-right">
                    {t.status === "MATCHED" && (
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="outline" className="max-sm:h-10" disabled={busy === t.id} onClick={() => run(t.id, () => setBankTxnStatus(t.id, "RECONCILED"), () => "Reconciled.")}><Check className="size-3.5" /> Confirm</Button>
                        <Button size="sm" variant="ghost" className="max-sm:size-10" aria-label="Undo match" title="Undo match" disabled={busy === t.id} onClick={() => run(t.id, () => setBankTxnStatus(t.id, "UNMATCHED"), () => "Unmatched.")}><X className="size-3.5" /></Button>
                      </div>
                    )}
                    {t.status === "UNMATCHED" && (
                      <div className="flex items-center justify-end gap-1">
                        {suggestions[t.id] && <span className="hidden items-center gap-0.5 text-meta text-primary sm:inline-flex"><Sparkles className="size-3" />{suggestions[t.id].code}</span>}
                        <Select disabled={busy === t.id} onValueChange={(code) => run(t.id, () => categorizeBankTxn(t.id, code), (d) => `Posted ${(d as { entryNo: string } | undefined)?.entryNo ?? ""}.`)} defaultValue={suggestions[t.id]?.code}>
                          <SelectTrigger aria-label="Categorize" className="h-8 w-40 max-sm:h-10"><SelectValue placeholder="Categorize…" /></SelectTrigger>
                          <SelectContent>
                            {accountOptions.map((a) => <SelectItem key={a.code} value={a.code}>{a.code} {a.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        <Button size="sm" variant="ghost" className="max-sm:size-10" aria-label="Ignore" disabled={busy === t.id} onClick={() => run(t.id, () => setBankTxnStatus(t.id, "IGNORED"), () => "Ignored.")} title="Ignore"><X className="size-3.5" /></Button>
                      </div>
                    )}
                    {t.status === "RECONCILED" && <span className="inline-flex items-center gap-1 text-xs text-success"><Check aria-hidden className="size-3.5" /> Done</span>}
                    {t.status === "IGNORED" && (
                      <Button size="sm" variant="ghost" className="max-sm:h-10" disabled={busy === t.id} onClick={() => run(t.id, () => setBankTxnStatus(t.id, "UNMATCHED"), () => "Restored.")}>Restore</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SectionCard>
    </div>
  );
}

function CreateAccount({ onCreate, busy }: { onCreate: (d: { name: string; bankName?: string; accountNo?: string; openingBalance?: number }) => void; busy: boolean }) {
  return (
    <Card className={`${CARD_LOOK} mx-auto max-w-md`}>
      <CardHeader><CardTitle className="text-base">Add a bank account</CardTitle></CardHeader>
      <CardContent><InlineForm onCreate={onCreate} busy={busy} /></CardContent>
    </Card>
  );
}

function InlineForm({ onCreate, busy, onCancel }: { onCreate: (d: { name: string; bankName?: string; accountNo?: string; openingBalance?: number }) => void; busy: boolean; onCancel?: () => void }) {
  const [name, setName] = React.useState("");
  const [bankName, setBankName] = React.useState("");
  const [accountNo, setAccountNo] = React.useState("");
  const [opening, setOpening] = React.useState("");
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <div><Label className="text-xs">Account name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Current — HDFC" /></div>
        <div><Label className="text-xs">Bank</Label><Input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="HDFC Bank" /></div>
        <div><Label className="text-xs">Last 4 / masked</Label><Input value={accountNo} onChange={(e) => setAccountNo(e.target.value)} placeholder="1234" /></div>
        <div><Label className="text-xs">Opening balance (₹)</Label><Input value={opening} onChange={(e) => setOpening(e.target.value)} inputMode="decimal" placeholder="0" /></div>
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={!name.trim() || busy} onClick={() => onCreate({ name, bankName: bankName || undefined, accountNo: accountNo || undefined, openingBalance: parseFloat(opening) || 0 })}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Save
        </Button>
        {onCancel && <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  );
}
