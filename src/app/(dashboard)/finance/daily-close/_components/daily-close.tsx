"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { closeDay, confirmMatch, explainReceipt, importStatement } from "@/actions/finance-ops-daily.actions";
import { shortRupees } from "@/lib/finance-ops/checks";
import type { CloseRow, CloseView } from "@/lib/finance-ops/server/close";
import { CARD_LOOK } from "@/app/(dashboard)/finance/_lib/look";

const ANSWER_TEXT: Record<string, string> = {
  ASK: "Asked",
  NOT_A_RECEIPT: "Not a new customer payment",
  DEPOSITED: "Deposited",
  BANK_TOMORROW: "Banking it tomorrow",
  BANK_DELAYED: "Bank is delayed",
};

type Pending = { row: CloseRow; answer: string } | null;

type Person = { id: string; name: string };

export function DailyClose({ data, canClose, people }: { data: CloseView; canClose: boolean; people: Person[] }) {
  const router = useRouter();
  const [pending, setPending] = React.useState<Pending>(null);
  const [busy, setBusy] = React.useState<string | null>(null);

  async function run(id: string, fn: () => Promise<{ success: boolean; error?: string }>, done: string) {
    setBusy(id);
    const r = await fn();
    setBusy(null);
    if (!r.success) return toast.error(r.error ?? "Not saved.");
    toast.success(done);
    router.refresh();
  }

  const label = data.closed ? "Day closed" : data.left ? `${data.left} left to explain` : "Close the day";

  return (
    <div className="space-y-6">
      <Import data={data} />

      <Card className={CARD_LOOK}>
        <CardContent className="space-y-1 p-4">
          <p className="text-title font-semibold tabular-nums">
            {data.receipts > 0
              ? `${data.matched} of ${data.receipts} receipts matched to the bank`
              : data.rows.length > 0
                ? "No new receipts. Bank lines to explain"
                : "No receipts to match yet"}
          </p>
          {data.rows.length === 0 ? (
            <p className="py-2 text-body text-muted-foreground">Nothing needs explaining. Close the day when you are ready.</p>
          ) : (
            <div className="divide-y divide-border/60">
              {data.rows.map((r) => (
                <div key={`${r.kind}-${r.refId}`} className="space-y-2 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block text-body font-medium">{r.title}</span>
                      <span className="block break-words text-meta text-muted-foreground">{r.detail}</span>
                      {r.suggestion && !r.answered && <span className="block text-meta text-muted-foreground">Possible match: {r.suggestion.why}</span>}
                    </span>
                    <span className="text-body font-semibold tabular-nums">{shortRupees(r.amount)}</span>
                  </div>
                  {r.answered ? (
                    <p className="text-meta text-muted-foreground">
                      {ANSWER_TEXT[r.answered.answer] ?? r.answered.answer}
                      {r.answered.note ? `: ${r.answered.note}` : ""}
                      {r.answered.by ? ` (${r.answered.by})` : ""}
                    </p>
                  ) : (
                    <Answers row={r} busy={busy === r.refId} onMatch={() => run(r.refId, () => confirmMatch({ paymentId: r.suggestion!.paymentId, bankTxnId: r.suggestion!.bankTxnId }), "Matched")} onPick={(answer) => setPending({ row: r, answer })} />
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <p className="text-meta text-muted-foreground">Anything still unmatched tomorrow at 18:30 goes to the MD.</p>

      {canClose && (
        <Button className="h-11 w-full rounded-[10px] bg-[linear-gradient(115deg,#9b2855,#71133c)]! font-bold text-white" size="lg" disabled={!!data.closed || data.left > 0 || busy === "close"} onClick={() => run("close", () => closeDay(), "Day closed")}>
          {busy === "close" && <Loader2 className="size-4 animate-spin" />} {label}
        </Button>
      )}
      {data.closed && <p className="text-center text-meta text-muted-foreground">Closed by {data.closed.by}.</p>}

      <ExplainDialog pending={pending} people={people} onClose={() => setPending(null)} />
    </div>
  );
}

function Answers({ row, busy, onMatch, onPick }: { row: CloseRow; busy: boolean; onMatch: () => void; onPick: (a: string) => void }) {
  const b = (text: string, onClick: () => void, primary = false) => (
    <Button size="sm" variant={primary ? "default" : "outline"} disabled={busy} onClick={onClick}>
      {text}
    </Button>
  );
  return (
    <div className="flex flex-wrap gap-2">
      {row.kind === "BANK_NO_RECEIPT" && (
        <>
          {row.suggestion ? b("Yes, match it", onMatch, true) : null}
          {b("Ask Sales", () => onPick("ASK"), !row.suggestion)}
          {b("Not a new customer payment", () => onPick("NOT_A_RECEIPT"))}
        </>
      )}
      {row.kind === "CASH_NOT_BANKED" && (
        <>
          {b("Deposited, add slip", () => onPick("DEPOSITED"), true)}
          {b("Bank it tomorrow", () => onPick("BANK_TOMORROW"))}
        </>
      )}
      {row.kind === "RECEIPT_NO_MONEY" && (
        <>
          {row.suggestion ? b("Yes, match it", onMatch, true) : null}
          {b("Ask who made it", () => onPick("ASK"), !row.suggestion)}
          {b("Bank is delayed", () => onPick("BANK_DELAYED"))}
        </>
      )}
    </div>
  );
}

function ExplainDialog({ pending, people, onClose }: { pending: Pending; people: Person[]; onClose: () => void }) {
  const router = useRouter();
  const [note, setNote] = React.useState("");
  const [slip, setSlip] = React.useState("");
  const [who, setWho] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    setNote("");
    setSlip("");
    setWho(pending?.row.askUserId ?? "");
  }, [pending]);
  if (!pending) return null;
  const { row, answer } = pending;
  const title = answer === "ASK" ? (row.kind === "BANK_NO_RECEIPT" ? "Ask Sales" : "Ask who made it") : answer === "DEPOSITED" ? "Deposited, add slip" : ANSWER_TEXT[answer];

  async function submit() {
    setBusy(true);
    const r = await explainReceipt({ kind: row.kind, refId: row.refId, answer, note, slipRef: slip, askUserId: who });
    setBusy(false);
    if (!r.success) return toast.error(r.error);
    toast.success(answer === "ASK" ? "Asked. They have a task with a deadline." : "Explained");
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {row.title}, {shortRupees(row.amount)}. {row.detail}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {answer === "ASK" && (
            <div className="space-y-1">
              <Label>Who</Label>
              <Select value={who} onValueChange={setWho}>
                <SelectTrigger><SelectValue placeholder="Pick a person" /></SelectTrigger>
                <SelectContent>
                  {people.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {answer === "DEPOSITED" && (
            <div className="space-y-1">
              <Label htmlFor="slip">Deposit slip number</Label>
              <Input id="slip" value={slip} onChange={(e) => setSlip(e.target.value)} />
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="note">{answer === "NOT_A_RECEIPT" ? "What this money is (for example a cash deposit of receipts already recorded, interest or a vendor refund)" : "Note (optional)"}</Label>
            <Textarea id="note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />} {answer === "ASK" ? "Send the ask" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Import({ data }: { data: CloseView }) {
  const router = useRouter();
  const [account, setAccount] = React.useState(data.bankAccounts[0]?.id ?? "");
  const [busy, setBusy] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  if (data.bankAccounts.length === 0) {
    return (
      <Card className={CARD_LOOK}>
        <CardContent className="p-4 text-body text-muted-foreground">No bank account is set up yet. An admin adds it under Finance, Bank and reconcile; then import the statement here.</CardContent>
      </Card>
    );
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setBusy(true);
    const csv = await f.text();
    const r = await importStatement({ bankAccountId: account, csv });
    setBusy(false);
    if (!r.success) return toast.error(r.error);
    const d = r.data;
    toast.success(`${d.imported} new bank ${d.imported === 1 ? "line" : "lines"}${d.duplicates ? `, ${d.duplicates} already imported` : ""}. ${d.matched} matched.`);
    router.refresh();
  }

  return (
    <Card className={CARD_LOOK}>
      <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <span className="min-w-0">
          <span className="block text-body font-medium">Today&apos;s bank statement</span>
          <span className="block text-meta text-muted-foreground">
            {data.lastImport ? `Last imported ${new Date(data.lastImport).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "Nothing imported yet"}. Importing the same file twice adds nothing.
          </span>
        </span>
        <div className="flex items-center gap-2">
          {data.bankAccounts.length > 1 && (
            <Select value={account} onValueChange={setAccount}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                {data.bankAccounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={onFile} />
          <Button variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Import statement (CSV)
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
