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
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { StatTile } from "@/components/ui/stat-tile";
import { hasPermission } from "@/lib/permissions";
import { istDayWindow } from "@/lib/home/ist";
import { formatIstDate, formatIstTime } from "@/lib/crm/follow-up-time";
import { RECENT_DAYS, loadChats, waitText, type ChatRow, type ChatStatus } from "@/lib/front-desk/chat-list.server";
import { chatWatchMode, chatWatchVisible } from "@/lib/front-desk/mode";

export const metadata: Metadata = { title: "WhatsApp chats · Veloria Grand" };

const MAX_ROWS = 200;
const TILE_LINK = "flex h-full *:h-full *:w-full";
const TH = "whitespace-nowrap px-2 py-1.5 text-left font-medium sm:px-3";
const TD = "whitespace-nowrap px-2 py-2.5 sm:px-3";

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
        eyebrow="Sales CRM"
        title="WhatsApp chats"
        description={`Who is waiting for a reply. Answer in AiSensy Live Chat, or call. ${checkedAt ? `Last checked ${when(checkedAt)}.` : "Not checked yet."}`}
        actions={
          <div className="flex gap-2">
            <Button asChild size="sm" variant={mine ? "outline" : "default"}>
              <Link href={href({ mine: false })}>Everyone</Link>
            </Button>
            <Button asChild size="sm" variant={mine ? "default" : "outline"}>
              <Link href={href({ mine: true })}>My leads</Link>
            </Button>
          </div>
        }
      />

      {chatWatchMode() === "preview" && (
        <p className="rounded-xl border border-border bg-muted px-4 py-3 text-body text-muted-foreground">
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

      <Card className="gap-0 p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-title font-semibold">{show ? STATUS[show].label : `Chats in the last ${RECENT_DAYS} days`}</h2>
          {show && (
            <Link href={href({ show: null })} className="text-body text-primary underline-offset-4 hover:underline">
              Show all
            </Link>
          )}
        </div>
        {list.length === 0 ? (
          <EmptyState tone="success" icon={<CheckCircle2 />} title="Nobody here" description="No chats match this view." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-body">
              <thead className="text-meta text-muted-foreground">
                <tr className="border-b border-border">
                  <th className={TH}>Customer</th>
                  <th className={TH}>Status</th>
                  <th className={TH}>Waiting</th>
                  <th className={TH}>Why</th>
                  <th className={TH}>Lead owner</th>
                  <th className={TH}>Last wrote</th>
                </tr>
              </thead>
              <tbody>
                {list.slice(0, MAX_ROWS).map((r) => (
                  <tr key={r.leadId} className="border-b border-border last:border-0">
                    <td className={TD}>
                      <Link href={`/leads/${r.leadId}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                        {r.customer}
                      </Link>
                    </td>
                    <td className={TD}>
                      <Badge variant={STATUS[r.status].variant}>{STATUS[r.status].label}</Badge>
                    </td>
                    <td className={TD}>{r.waitingSince ? waitText(r.waitingSince, now) : "–"}</td>
                    <td className={TD}>{why(r)}</td>
                    <td className={TD}>{r.owner?.name ?? "No owner"}</td>
                    <td className={TD}>{when(r.lastCustomerAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.length > MAX_ROWS && <p className="mt-3 text-meta text-muted-foreground">And {list.length - MAX_ROWS} more.</p>}
          </div>
        )}
      </Card>
      <p className="text-meta text-muted-foreground">
        Only people who have a lead in the CRM are listed. Message text stays in AiSensy. A call, a note on the lead, or taking the chat over counts as an answer.
      </p>
    </div>
  );
}
