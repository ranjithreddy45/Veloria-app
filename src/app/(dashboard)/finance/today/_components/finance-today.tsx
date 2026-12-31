"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { approveCorporateCredit, recordCorporateCredit } from "@/actions/finance-ops-money.actions";
import { askAboutItem, giveDate, mdDecide, recordCall, resolveItem } from "@/actions/finance-ops-daily.actions";
import { shortRupees } from "@/lib/finance-ops/checks";
import type { ItemView, TodayView } from "@/lib/finance-ops/server/today";
import { dayLabel } from "@/lib/finance-ops/chase";
import { CARD_LOOK } from "@/app/(dashboard)/finance/_lib/look";

type Mode = "call" | "ask" | "date" | "resolve" | "payby" | "allow" | "credit";
type Open = { mode: Mode; item: ItemView } | null;

const MONEY = new Set(["LOW_PAID_15", "BALANCE_3", "EVENT_OVER", "CREDIT_OVERDUE"]);

export function FinanceToday({ data, isMd, isFinance, meId }: { data: TodayView; isMd: boolean; isFinance: boolean; meId: string }) {
  const [open, setOpen] = React.useState<Open>(null);
  const c = data.collect;
  const pct = c.total > 0 ? Math.round((c.collected / c.total) * 100) : 0;

  return (
    <div className="space-y-6">
      <Card className={CARD_LOOK}>
        <CardContent className="space-y-3 p-5">
          <p className="text-meta text-muted-foreground">Today, {data.dayLabel}</p>
          {c.events === 0 ? (
            <p className="text-[15.5px] font-bold leading-snug tracking-[-0.01em] text-foreground">No events in the next 7 days</p>
          ) : (
            <>
              <div>
                <p className="text-display font-semibold tabular-nums">{shortRupees(c.toCollect)} to collect</p>
                <p className="text-body text-muted-foreground">
                  {c.events} {c.events === 1 ? "event" : "events"} in the next 7 days
                </p>
              </div>
              <Progress value={pct} aria-label="Collected so far" />
              <p className="text-meta text-muted-foreground tabular-nums">
                {shortRupees(c.collected)} of {shortRupees(c.total)} collected
              </p>
            </>
          )}
        </CardContent>
      </Card>

      {isMd && data.forMd.length > 0 && (
        <Section title="Needs the MD" right={`${data.forMd.length} open`}>
          {data.forMd.map((i) => (
            <Row key={i.id} item={i}>
              {i.rule === "BALANCE_3" && !i.mdDecision ? (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => setOpen({ mode: "payby", item: i })}>Set a pay-by date</Button>
                  <Button size="sm" variant="outline" onClick={() => setOpen({ mode: "allow", item: i })}>Allow unpaid</Button>
                </div>
              ) : i.mdDecision ? (
                <span className="text-meta text-muted-foreground">{i.mdDecision === "ALLOWED" ? "You allowed it" : `Pay by ${i.promisedDate}`}</span>
              ) : i.link ? (
                <Button size="sm" variant="outline" asChild><Link href={i.link}>Open</Link></Button>
              ) : null}
            </Row>
          ))}
        </Section>
      )}

      {isMd && data.creditWaiting.length > 0 && (
        <Section title="Corporate credit waiting for you" right={`${data.creditWaiting.length}`}>
          {data.creditWaiting.map((c) => (
            <CreditRow key={c.invoiceId} c={c} canApprove={c.addedById !== meId} />
          ))}
        </Section>
      )}

      <Section title="Act now" right={data.actNow.length ? `${data.actNow.length} open` : undefined}>
        {data.actNow.length === 0 ? (
          <p className="py-3 text-body text-muted-foreground">Nothing needs action right now.</p>
        ) : (
          data.actNow.map((i) => (
            <Row key={i.id} item={i}>
              {isFinance || isMd ? <ItemButtons item={i} onPick={(mode) => setOpen({ mode, item: i })} /> : null}
            </Row>
          ))
        )}
      </Section>

      {data.unexplained > 0 && (
        <Link href="/finance/daily-close" className="block">
          <Card className={`${CARD_LOOK} hover:bg-muted/40`}>
            <CardContent className="flex items-center justify-between gap-3 p-4">
              <span>
                <span className="block text-body font-medium">
                  {data.unexplained} left to explain: receipts and bank lines not matched
                </span>
                <span className="block text-meta text-muted-foreground">Finish in today&apos;s daily close</span>
              </span>
              <span className="text-meta font-medium">Open</span>
            </CardContent>
          </Card>
        </Link>
      )}
      {data.unexplained === 0 && !data.closedToday && (
        <p className="text-meta text-muted-foreground">
          Every receipt is matched or explained. <Link className="underline" href="/finance/daily-close">Close the day</Link> by 18:30.
        </p>
      )}

      {data.waiting.length > 0 && (
        <Section title="Waiting" right={`${data.waiting.length}`}>
          {data.waiting.map((i) => (
            <Row key={i.id} item={i}>
              {(isFinance || isMd) && <ItemButtons item={i} onPick={(mode) => setOpen({ mode, item: i })} />}
            </Row>
          ))}
        </Section>
      )}

      <Section title="Due next">
        {data.dueNext.length === 0 ? (
          <p className="py-3 text-body text-muted-foreground">No instalments are due.</p>
        ) : (
          data.dueNext.map((d) => (
            <Link key={`${d.invoiceId}-${d.dueDay}`} href={`/invoices/${d.invoiceId}`} className="flex items-center justify-between gap-3 rounded-md px-1 py-2 hover:bg-muted/50">
              <span className="min-w-0 truncate text-body">
                {d.label}, {d.dueLabel}
              </span>
              <span className="text-body font-semibold tabular-nums">{shortRupees(d.amount)}</span>
            </Link>
          ))
        )}
      </Section>

      <ActionDialog open={open} onClose={() => setOpen(null)} people={data.people.filter((p) => p.id !== meId)} />
    </div>
  );
}

function Section({ title, right, children }: { title: string; right?: string; children: React.ReactNode }) {
  return (
    <Card className={CARD_LOOK}>
      <CardContent className="space-y-1 p-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[15.5px] font-bold leading-snug tracking-[-0.01em] text-foreground">{title}</h2>
          {right && <span className="text-meta text-muted-foreground">{right}</span>}
        </div>
        <div className="divide-y divide-border/60">{children}</div>
      </CardContent>
    </Card>
  );
}

function Row({ item, children }: { item: ItemView; children?: React.ReactNode }) {
  const status = item.withMd ? "With the MD" : item.late ? "Late" : null;
  return (
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-body font-medium">
          {item.title}
          {status && <span className={`ml-2 text-meta font-medium ${item.withMd || item.late ? "text-destructive" : ""}`}>{status}</span>}
        </p>
        <p className="text-meta text-muted-foreground">
          {item.detail}
          {item.amount != null ? `, ${shortRupees(item.amount)}` : ""}
        </p>
        {item.waitingFor && <p className="text-meta text-muted-foreground">Waiting for {item.waitingFor}</p>}
        {item.promisedDate && !item.mdDecision && <p className="text-meta text-muted-foreground">Date given: {item.promisedDate}</p>}
        {item.callCount > 0 && (
          <p className="text-meta text-muted-foreground">
            Called {item.callCount} {item.callCount === 1 ? "time" : "times"}
            {item.lastAction === "CALLED" && item.lastActionNote ? `: ${item.lastActionNote}` : ""}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

function ItemButtons({ item, onPick }: { item: ItemView; onPick: (m: Mode) => void }) {
  const main =
    item.doKind === "CALL" ? (
      <Button size="sm" onClick={() => onPick("call")}>Call</Button>
    ) : item.doKind === "ASK" ? (
      <Button size="sm" onClick={() => onPick("ask")}>Ask</Button>
    ) : item.doKind === "RESOLVE" ? (
      <Button size="sm" onClick={() => onPick("resolve")}>{item.doLabel}</Button>
    ) : (
      <Button size="sm" asChild><Link href={item.link ?? "/finance/daily-close"}>{item.doLabel}</Link></Button>
    );
  return (
    <div className="flex shrink-0 items-center gap-1">
      {main}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label="More actions"><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {item.doKind !== "ASK" && <DropdownMenuItem onSelect={() => onPick("ask")}>Ask the person responsible</DropdownMenuItem>}
          <DropdownMenuItem disabled={!item.canMoveDate} onSelect={() => onPick("date")}>
            {item.promisedDate ? (item.canMoveDate ? "Move the date (once)" : "Date already moved") : "Give a date"}
          </DropdownMenuItem>
          {MONEY.has(item.rule) && item.entityType === "Invoice" && <DropdownMenuItem onSelect={() => onPick("credit")}>Corporate credit (purchase order)</DropdownMenuItem>}
          {item.link && <DropdownMenuItem asChild><Link href={item.link}>Open the record</Link></DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function CreditRow({ c, canApprove }: { c: TodayView["creditWaiting"][number]; canApprove: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <span className="min-w-0">
        <span className="block text-body font-medium">{c.invoiceNumber}: PO {c.poNumber}</span>
        <span className="block text-meta text-muted-foreground">Due on {dayLabel(c.creditDate)} instead of before the event. Entered by {c.addedBy}</span>
      </span>
      {canApprove ? (
        <Button size="sm" disabled={busy} onClick={async () => {
          setBusy(true);
          const r = await approveCorporateCredit({ id: c.id });
          setBusy(false);
          if (!r.success) return toast.error(r.error);
          toast.success("Credit approved");
          router.refresh();
        }}>Approve credit</Button>
      ) : (
        <span className="text-meta text-muted-foreground">You entered it; Finance must enter it for you to approve</span>
      )}
    </div>
  );
}

const TITLES: Record<Mode, { title: string; desc: string; button: string }> = {
  call: { title: "Record the call", desc: "What did the customer say? The item stays until the money arrives.", button: "Save the call" },
  ask: { title: "Ask the person responsible", desc: "They get a task due by the end of the next working day. The item shows it is waiting for them.", button: "Send the ask" },
  date: { title: "Give a date", desc: "The item waits until this date. A date can be moved once.", button: "Save the date" },
  resolve: { title: "Not a duplicate", desc: "Say why this bill is not a duplicate. The warning closes.", button: "Close the warning" },
  payby: { title: "Set a pay-by date", desc: "The customer must pay by this date. Finance chases it.", button: "Set the date" },
  allow: { title: "Allow the event unpaid", desc: "The event runs without full payment. It still counts as not paid on time.", button: "Allow it" },
  credit: { title: "Corporate credit", desc: "Enter the purchase order and credit date. The MD approves it; then the money is due on the credit date.", button: "Send to the MD" },
};

function ActionDialog({ open, onClose, people }: { open: Open; onClose: () => void; people: TodayView["people"] }) {
  const router = useRouter();
  const [note, setNote] = React.useState("");
  const [day, setDay] = React.useState("");
  const [who, setWho] = React.useState("");
  const [po, setPo] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    setNote("");
    setDay("");
    setWho("");
    setPo("");
  }, [open]);
  if (!open) return null;
  const t = TITLES[open.mode];
  const needsDay = open.mode === "date" || open.mode === "payby" || open.mode === "credit";

  async function submit() {
    if (!open || busy) return;
    setBusy(true);
    const id = open.item.id;
    const r =
      open.mode === "call" ? await recordCall({ itemId: id, note })
      : open.mode === "ask" ? await askAboutItem({ itemId: id, userId: who, note })
      : open.mode === "date" ? await giveDate({ itemId: id, day, note })
      : open.mode === "resolve" ? await resolveItem({ itemId: id, note })
      : open.mode === "payby" ? await mdDecide({ itemId: id, decision: "PAY_BY", day, note })
      : open.mode === "allow" ? await mdDecide({ itemId: id, decision: "ALLOWED", note })
      : await recordCorporateCredit({ invoiceId: open.item.entityId, poNumber: po, creditDate: day });
    setBusy(false);
    if (!r.success) {
      toast.error(r.error);
      return;
    }
    toast.success(open.mode === "ask" ? "Asked. They have a task with a deadline." : "Saved");
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{open.item.title}{open.item.detail ? `. ${open.item.detail}` : ""}</DialogDescription>
        </DialogHeader>
        <p className="text-meta text-muted-foreground">{t.desc}</p>
        <div className="space-y-3">
          {open.mode === "ask" && (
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
          {open.mode === "credit" && (
            <div className="space-y-1">
              <Label htmlFor="po">Purchase order number</Label>
              <Input id="po" value={po} onChange={(e) => setPo(e.target.value)} />
            </div>
          )}
          {needsDay && (
            <div className="space-y-1">
              <Label htmlFor="day">{open.mode === "credit" ? "Credit date" : "Date"}</Label>
              <Input id="day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
            </div>
          )}
          {open.mode !== "credit" && (
            <div className="space-y-1">
              <Label htmlFor="note">{open.mode === "call" ? "What they said" : open.mode === "ask" ? "What you need" : "Note"}</Label>
              <Textarea id="note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />} {t.button}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
