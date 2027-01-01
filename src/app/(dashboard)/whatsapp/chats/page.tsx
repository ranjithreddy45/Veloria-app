// ============================================================
// /whatsapp/chats: who is waiting for a reply on WhatsApp, and whose lead it is.
// Owner, 23 Dec 2026: "they dont know what messages are coming and which are
// being replied which are neglected". The team replies in AiSensy; this page
// shows what the chat watch last saw there (docs/whatsapp-front-desk/SPEC.md).
// Read-only. ?mine=1 = my leads only, ?show=<status> = one kind of chat.
// ============================================================

import Link from "next/link";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AlarmClock, CheckCircle2, History, MessagesSquare, UserRound } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ListBody, ListCard, ListFooter, ListTab, ListTabs } from "@/components/ui/list-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatTile } from "@/components/ui/stat-tile";
import { hasPermission } from "@/lib/permissions";
import { istDayWindow } from "@/lib/home/ist";
import { formatIstDate, formatIstTime } from "@/lib/crm/follow-up-time";
import { RECENT_DAYS, loadChats, waitText, type ChatRow, type ChatStatus } from "@/lib/front-desk/chat-list.server";
import { chatWatchMode, chatWatchVisible } from "@/lib/front-desk/mode";

export const metadata: Metadata = { title: "WhatsApp chats · Veloria Grand" };

const MAX_ROWS = 200;
const TILE_LINK = "flex h-full *:h-full *:w-full";
const TH = "px-3 first:pl-[19px] last:pr-[19px]";
const TD = "px-3 py-3 text-[13px] first:pl-[19px] last:pr-[19px]";
// "Everyone | My leads": the two-way switch at the right end of the tab row, as List | Board on Leads.
const SCOPE_BOX =
  "flex max-w-full shrink-0 items-center gap-px rounded-[10px] bg-border/70 p-0.5 md:border md:border-border md:bg-muted/45 md:p-[3px]";
const SCOPE =
  "inline-flex h-9 min-w-10 shrink-0 items-center justify-center whitespace-nowrap rounded-lg px-2.5 text-[12px] outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-7";
const SCOPE_ON = "bg-card font-bold text-primary shadow-[0_1px_3px_#31202b1c] dark:bg-primary/15";
const SCOPE_OFF = "font-medium text-muted-foreground hover:text-primary";

const STATUS: Record<ChatStatus, { label: string; variant: "destructive" | "warning" | "outline" | "secondary" }> = {
  waiting: { label: "Waiting", variant: "destructive" },
  "just-now": { label: "Just wrote", variant: "warning" },
  old: { label: "Never answered", variant: "warning" },
  person: { label: "With our team", variant: "secondary" },
  replied: { label: "Replied", variant: "outline" },
  closed: { label: "Closed", variant: "outline" },
};
const ORDER: ChatStatus[] = ["waiting", "just-now", "old", "person", "replied", "closed"];

const when = (d: Date | null) => (d ? `${formatIstDate(d)}, ${formatIstTime(d)}` : "–");
const why = (r: ChatRow) => (r.waitingSince ? (r.waitKind === "asked" ? "Asked for a person" : "No reply to their last message") : "–");

export default async function WhatsAppChatsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/sign-in");
  if (!chatWatchVisible(session.user.role)) notFound();
  if (!hasPermission(session.user.role, "whatsapp:read") || !hasPermission(session.user.role, "leads:read")) redirect("/not-authorized");

  const sp = await searchParams;
  const mine = sp.mine === "1";
  const show = ORDER.find((s) => s === sp.show) ?? null;
  const now = new Date();
  const { rows, checkedAt } = await loadChats(now, mine ? session.user.id : undefined);

  const count = (s: ChatStatus) => rows.filter((r) => r.status === s).length;
  const dayStart = istDayWindow(now).start;
  const wroteToday = rows.filter((r) => r.lastCustomerAt && r.lastCustomerAt >= dayStart).length;
  const list = rows
    .filter((r) => (show ? r.status === show : r.status !== "old"))
    .sort(
      (a, b) =>
        ORDER.indexOf(a.status) - ORDER.indexOf(b.status) ||
        (a.waitingSince && b.waitingSince
          ? a.waitingSince.getTime() - b.waitingSince.getTime()
          : (b.lastCustomerAt?.getTime() ?? 0) - (a.lastCustomerAt?.getTime() ?? 0)),
    );
  const href = (next: { mine?: boolean; show?: ChatStatus | null }) => {
    const q = new URLSearchParams();
    if (next.mine ?? mine) q.set("mine", "1");
    const s = next.show === undefined ? show : next.show;
    if (s) q.set("show", s);
    return `/whatsapp/chats${q.size ? `?${q}` : ""}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="WhatsApp chats"
        description={`Who is waiting for a reply. Answer in AiSensy Live Chat, or call. ${checkedAt ? `Last checked ${when(checkedAt)}.` : "Not checked yet."}`}
      />

      {chatWatchMode() === "preview" && (
        <p className="rounded-[12px] border border-border bg-muted px-4 py-3 text-[13px] text-muted-foreground">
          Preview: only you can see this page, and the team gets no alerts from it yet.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Link href={href({ show: "waiting" })} className={TILE_LINK}>
          <StatTile label="Waiting for us" value={count("waiting")} accent="rose" icon={<AlarmClock className="size-4" />} sub={`In the last ${RECENT_DAYS} days`} />
        </Link>
        <Link href={href({ show: "person" })} className={TILE_LINK}>
          <StatTile label="With our team" value={count("person")} accent="blue" icon={<UserRound className="size-4" />} sub="Someone took the chat over" />
        </Link>
        <Link href={href({ show: null })} className={TILE_LINK}>
          <StatTile label="Wrote today" value={wroteToday} accent="emerald" icon={<MessagesSquare className="size-4" />} sub="Customers, any status" />
        </Link>
        <Link href={href({ show: "old" })} className={TILE_LINK}>
          <StatTile label="Never answered" value={count("old")} accent="amber" icon={<History className="size-4" />} sub={`Older than ${RECENT_DAYS} days, lead still open`} />
        </Link>
      </div>

      {/* One list card: the kinds of chat as tabs, whose leads on the right, then the rows. */}
      <ListCard>
        <ListTabs
          label="Chats by status"
          end={
            <div className={SCOPE_BOX} role="group" aria-label="Whose leads">
              <Link href={href({ mine: false })} aria-current={mine ? undefined : "true"} className={`${SCOPE} ${mine ? SCOPE_OFF : SCOPE_ON}`}>
                Everyone
              </Link>
              <Link href={href({ mine: true })} aria-current={mine ? "true" : undefined} className={`${SCOPE} ${mine ? SCOPE_ON : SCOPE_OFF}`}>
                My leads
              </Link>
            </div>
          }
        >
          <ListTab href={href({ show: null })} active={!show} count={rows.length - count("old")}>
            {`Last ${RECENT_DAYS} days`}
          </ListTab>
          {ORDER.map((s) => (
            <ListTab key={s} href={href({ show: s })} active={show === s} count={count(s)}>
              {STATUS[s].label}
            </ListTab>
          ))}
        </ListTabs>
        <ListBody className="md:border-t-0">
          {list.length === 0 ? (
            <EmptyState tone="success" icon={<CheckCircle2 />} title="Nobody here" description="No chats match this view." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className={TH}>Customer</TableHead>
                  <TableHead className={TH}>Status</TableHead>
                  <TableHead className={TH}>Waiting</TableHead>
                  <TableHead className={TH}>Why</TableHead>
                  <TableHead className={TH}>Lead owner</TableHead>
                  <TableHead className={TH}>Last wrote</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.slice(0, MAX_ROWS).map((r) => (
                  <TableRow key={r.leadId}>
                    <TableCell className={TD}>
                      <Link href={`/leads/${r.leadId}`} className="font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline">
                        {r.customer}
                      </Link>
                    </TableCell>
                    <TableCell className={TD}>
                      <Badge variant={STATUS[r.status].variant}>{STATUS[r.status].label}</Badge>
                    </TableCell>
                    <TableCell className={TD}>{r.waitingSince ? waitText(r.waitingSince, now) : "–"}</TableCell>
                    <TableCell className={TD}>{why(r)}</TableCell>
                    <TableCell className={TD}>{r.owner?.name ?? "No owner"}</TableCell>
                    <TableCell className={TD}>{when(r.lastCustomerAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </ListBody>
        {list.length > MAX_ROWS && <ListFooter>And {list.length - MAX_ROWS} more.</ListFooter>}
      </ListCard>
      <p className="text-[12px] leading-relaxed text-muted-foreground">
        Only people who have a lead in the CRM are listed. Message text stays in AiSensy. A call, a note on the lead, or taking the chat over counts as an answer.
      </p>
    </div>
  );
}
