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
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, ListBody, ListCard, ListFooter, ListTab, ListTabs } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { StatTile } from "@/components/ui/stat-tile";
import { hasPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { LOOK_LINK, LOOK_SWITCH, LOOK_SWITCH_ITEM, LOOK_SWITCH_ON } from "@/lib/ui/workspace-look";
import { istDayWindow } from "@/lib/home/ist";
import { formatIstDate, formatIstTime } from "@/lib/crm/follow-up-time";
import { RECENT_DAYS, loadChats, waitText, type ChatRow, type ChatStatus } from "@/lib/front-desk/chat-list.server";
import { chatWatchMode, chatWatchVisible } from "@/lib/front-desk/mode";

export const metadata: Metadata = { title: "WhatsApp chats · Veloria Grand" };

const MAX_ROWS = 200;
// The design's status badge: a pastel ground and a dot. Red is kept for the one status that needs someone now.
const STATUS: Record<ChatStatus, { label: string; tone: "red" | "gold" | "blue" | "teal" | "grey" }> = {
  waiting: { label: "Waiting", tone: "red" },
  "just-now": { label: "Just wrote", tone: "gold" },
  old: { label: "Never answered", tone: "gold" },
  person: { label: "With our team", tone: "blue" },
  replied: { label: "Replied", tone: "teal" },
  closed: { label: "Closed", tone: "grey" },
};
const ORDER: ChatStatus[] = ["waiting", "just-now", "old", "person", "replied", "closed"];

const when = (d: Date | null) => (d ? `${formatIstDate(d)}, ${formatIstTime(d)}` : "–");
// Why the customer is waiting: the soft second line under the name. Nothing when nobody is waiting.
const why = (r: ChatRow) => (r.waitingSince ? (r.waitKind === "asked" ? "Asked for a person" : "No reply to their last message") : null);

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

  // cn(), not a template: the chosen piece's colours must win over the base's.
  const scope = (on: boolean) => cn(LOOK_SWITCH_ITEM, on && LOOK_SWITCH_ON);

  return (
    <div className="space-y-6">
      <PageHeader
        title="WhatsApp chats"
        description={`Work through customers waiting for a reply, oldest first. Answer in AiSensy Live Chat, or call. ${checkedAt ? `Last checked ${when(checkedAt)}.` : "Not checked yet."}`}
        actions={
          <Link href="/whatsapp/console" className={`min-h-10 ${LOOK_LINK}`}>
            Open console <ArrowRight className="size-4" aria-hidden />
          </Link>
        }
      />

      {chatWatchMode() === "preview" && (
        <p className="rounded-[12px] border border-border bg-muted px-4 py-3 text-[13px] text-muted-foreground">
          Preview: only you can see this page, and the team gets no alerts from it yet.
        </p>
      )}

      {/* One joined strip; each number opens its own view of the list below. */}
      <MetricStrip>
        <StatTile href={href({ show: "waiting" })} label="Waiting for us" value={count("waiting")} sub={`In the last ${RECENT_DAYS} days`} />
        <StatTile href={href({ show: "person" })} label="With our team" value={count("person")} sub="Someone took the chat over" />
        <StatTile href={href({ show: null })} label="Wrote today" value={wroteToday} sub="Customers, any status" />
        <StatTile href={href({ show: "old" })} label="Never answered" value={count("old")} sub={`Older than ${RECENT_DAYS} days, lead still open`} />
      </MetricStrip>

      {/* One list card: the kinds of chat as tabs, whose leads on the right, then the rows. */}
      <ListCard>
        <ListTabs
          label="Chats by status"
          end={
            <div className={LOOK_SWITCH} role="group" aria-label="Whose leads">
              <Link href={href({ mine: false })} aria-current={mine ? undefined : "true"} className={scope(!mine)}>
                Everyone
              </Link>
              <Link href={href({ mine: true })} aria-current={mine ? "true" : undefined} className={scope(mine)}>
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
            <EmptyState
              tone="success"
              icon={<CheckCircle2 />}
              title="Nobody here"
              description={
                show
                  ? "No chats with this status. Choose another tab to see the rest."
                  : mine
                    ? `None of your leads wrote in the last ${RECENT_DAYS} days. Choose Everyone to see the whole team.`
                    : `No customer with a lead wrote in the last ${RECENT_DAYS} days.`
              }
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead>Waiting</TableHead>
                  <TableHead>Lead owner</TableHead>
                  <TableHead>Last wrote</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-[34px]">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.slice(0, MAX_ROWS).map((r) => (
                  <TableRow key={r.leadId}>
                    <TableCell>
                      <RowTitle lead={<Face name={r.customer} seed={r.leadId} />} sub={why(r) ?? undefined} href={`/leads/${r.leadId}`}>
                        {r.customer}
                      </RowTitle>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {r.waitingSince ? <b>{waitText(r.waitingSince, now)}</b> : "–"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{r.owner?.name ?? "No owner"}</TableCell>
                    <TableCell className="whitespace-nowrap">{when(r.lastCustomerAt)}</TableCell>
                    <TableCell>
                      <Badge variant={STATUS[r.status].tone} dot>
                        {STATUS[r.status].label}
                      </Badge>
                    </TableCell>
                    <TableRowChevron href={`/leads/${r.leadId}`} label={`Open the lead of ${r.customer}`} />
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
