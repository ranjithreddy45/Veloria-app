"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarClock, CheckCircle2, Clock, Loader2, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile, ListRow, SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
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
import { CARD_ROW, PHONE_TAPS } from "@/app/(dashboard)/finance/_lib/look";
import { LOOK_HERO, LOOK_HERO_EYEBROW, LOOK_HERO_FIGURE, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";

type Mode = "call" | "ask" | "date" | "resolve" | "payby" | "allow" | "credit";
type Open = { mode: Mode; item: ItemView } | null;

const MONEY = new Set(["LOW_PAID_15", "BALANCE_3", "EVENT_OVER", "CREDIT_OVERDUE"]);

export function FinanceToday({ data, isMd, isFinance, meId }: { data: TodayView; isMd: boolean; isFinance: boolean; meId: string }) {
  const [open, setOpen] = React.useState<Open>(null);
  const c = data.collect;
  const pct = c.total > 0 ? Math.round((c.collected / c.total) * 100) : 0;

  return (
    <div className="space-y-6">
      <MetricStrip>
        {isMd && <StatTile label="Needs the MD" value={data.forMd.length + data.creditWaiting.length} sub="Waiting for a decision" />}
        <StatTile label="Act now" value={data.actNow.length} sub={data.actNow.length === 0 ? "Nothing is urgent" : "Most urgent on top"} />
        <StatTile label="Waiting" value={data.waiting.length} sub="On a date or a person" />
        <StatTile
          label="Left to explain"
          value={data.unexplained}
          sub={data.unexplained > 0 ? "Receipts and bank lines not matched" : data.closedToday ? "Today is closed" : "Every receipt is matched"}
          href="/finance/daily-close"
        />
        <StatTile label="Due next" value={data.dueNext.length} sub={data.dueNext.length === 0 ? "No instalments are due" : data.dueNext.length === 1 ? "Instalment coming up" : "Instalments coming up"} />
      </MetricStrip>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] lg:grid-rows-[auto_1fr] lg:items-start">
        {/* The money to collect for the next 7 days: the page's one big number. */}
        <div className={`${LOOK_HERO} lg:col-start-2 lg:row-start-1`}>
          <div>
            <p className={LOOK_HERO_EYEBROW}>To collect · next 7 days</p>
            {c.events === 0 ? (
              <p className="mt-3 text-[17px] font-[640] leading-snug tracking-[-0.02em]">No events in the next 7 days</p>
            ) : (
              <p className={`${LOOK_HERO_FIGURE} mt-2 tabular-nums`}>{shortRupees(c.toCollect)}</p>
            )}
          </div>
          <div>
            {c.events > 0 && (
              <>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-[16px] font-[650] tracking-[-0.02em]">{pct}% collected</p>
                  <p className="text-[12.5px] text-white/75">
                    {c.events} {c.events === 1 ? "event" : "events"}
                  </p>
                </div>
                <Progress value={pct} aria-label="Collected so far" className="mt-2.5 h-1.5 bg-white/20 [&>[data-slot=progress-indicator]]:bg-[#f5d5ab]" />
                <p className="mt-2.5 text-[12.5px] tabular-nums text-white/75">
                  {shortRupees(c.collected)} of {shortRupees(c.total)} collected
                </p>
              </>
            )}
            <p className="mt-3 text-[12.5px] text-white/75">Today, {data.dayLabel}</p>
          </div>
        </div>

        <div className={`min-w-0 space-y-6 lg:col-start-1 lg:row-span-2 lg:row-start-1 ${PHONE_TAPS}`}>
          {isMd && data.forMd.length > 0 && (
            <Section title="Needs the MD" right={`${data.forMd.length} open`}>
              {data.forMd.map((i) => (
                <Row key={i.id} item={i}>
                  {i.rule === "BALANCE_3" && !i.mdDecision ? (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button size="sm" onClick={() => setOpen({ mode: "payby", item: i })}>Set a pay-by date</Button>
                      <Button size="sm" variant="outline" onClick={() => setOpen({ mode: "allow", item: i })}>Allow unpaid</Button>
                    </div>
                  ) : i.mdDecision ? (
                    <span className="text-[12px] text-muted-foreground">{i.mdDecision === "ALLOWED" ? "You allowed it" : `Pay by ${i.promisedDate}`}</span>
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
              <EmptyState
                icon={<CheckCircle2 className="size-5" />}
                title="Nothing needs action right now"
                description="New items show here as soon as a payment runs late or a bill needs a second look."
              />
            ) : (
              data.actNow.map((i) => (
                <Row key={i.id} item={i}>
                  {isFinance || isMd ? <ItemButtons item={i} onPick={(mode) => setOpen({ mode, item: i })} /> : null}
                </Row>
              ))
            )}
          </Section>

          {data.unexplained > 0 && (
            <SectionCard flush>
              <ListRow
                href="/finance/daily-close"
                lead={<IconTile tone="gold"><Clock /></IconTile>}
                title={`${data.unexplained} left to explain: receipts and bank lines not matched`}
                sub="Finish in today's daily close"
              />
            </SectionCard>
          )}
          {data.unexplained === 0 && !data.closedToday && (
            <p className="text-[12.5px] text-muted-foreground">
              Every receipt is matched or explained.{" "}
              <Link className="inline-flex min-h-10 items-center font-semibold text-primary hover:underline sm:min-h-0" href="/finance/daily-close">Close the day</Link> by 18:30.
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
        </div>

        <SectionCard title="Due next" flush className="lg:col-start-2 lg:row-start-2">
          {data.dueNext.length === 0 ? (
            <EmptyState
              icon={<CalendarClock className="size-5" />}
              title="No instalments are due"
              description="The next instalment shows here once an invoice has a payment plan."
            />
          ) : (
            data.dueNext.map((d) => (
              <ListRow
                key={`${d.invoiceId}-${d.dueDay}`}
                href={`/invoices/${d.invoiceId}`}
                title={d.label}
                sub={d.dueLabel}
                end={<b className="tabular-nums text-foreground">{shortRupees(d.amount)}</b>}
                mark="chevron"
              />
            ))
          )}
        </SectionCard>
      </div>

      <ActionDialog open={open} onClose={() => setOpen(null)} people={data.people.filter((p) => p.id !== meId)} />
    </div>
  );
}

function Section({ title, right, children }: { title: string; right?: string; children: React.ReactNode }) {
  return (
    <SectionCard title={title} action={right ? <span className="text-[12.5px] text-muted-foreground">{right}</span> : undefined} flush>
      {children}
    </SectionCard>
  );
}

function Row({ item, children }: { item: ItemView; children?: React.ReactNode }) {
  const status = item.withMd ? "With the MD" : item.late ? "Late" : null;
  return (
    <div className={CARD_ROW}>
      <div className="min-w-0">
        <p className={`${LOOK_ROW_NAME} flex flex-wrap items-center gap-x-2 gap-y-1`}>
          {item.title}
          {status && <Badge variant="red" dot>{status}</Badge>}
        </p>
        <p className={LOOK_ROW_SUB}>
          {item.detail}
          {item.amount != null ? `, ${shortRupees(item.amount)}` : ""}
        </p>
        {item.waitingFor && <p className={LOOK_ROW_SUB}>Waiting for {item.waitingFor}</p>}
        {item.promisedDate && !item.mdDecision && <p className={LOOK_ROW_SUB}>Date given: {item.promisedDate}</p>}
        {item.callCount > 0 && (
          <p className={LOOK_ROW_SUB}>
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
  // Quiet buttons: a list of rows must not be a wall of wine buttons (the
  // page's one wine button is "Daily close" beside the title).
  const main =
    item.doKind === "CALL" ? (
      <Button size="sm" variant="outline" onClick={() => onPick("call")}>Call</Button>
    ) : item.doKind === "ASK" ? (
      <Button size="sm" variant="outline" onClick={() => onPick("ask")}>Ask</Button>
    ) : item.doKind === "RESOLVE" ? (
      <Button size="sm" variant="outline" onClick={() => onPick("resolve")}>{item.doLabel}</Button>
    ) : (
      <Button size="sm" variant="outline" asChild><Link href={item.link ?? "/finance/daily-close"}>{item.doLabel}</Link></Button>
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
    <div className={CARD_ROW}>
      <span className="min-w-0">
        <span className={LOOK_ROW_NAME}>{c.invoiceNumber}: PO {c.poNumber}</span>
        <span className={LOOK_ROW_SUB}>Due on {dayLabel(c.creditDate)} instead of before the event. Entered by {c.addedBy}</span>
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
        <span className="text-[12px] text-muted-foreground">You entered it; Finance must enter it for you to approve</span>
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
