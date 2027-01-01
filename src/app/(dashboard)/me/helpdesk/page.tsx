import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import {
  getMyTickets, getHelpdeskQueue, getHelpdeskCategories, getArticles,
} from "@/actions/hr-helpdesk.actions";
import { HelpdeskHome, RaiseDialog, SeedCategoriesButton } from "@/app/(dashboard)/people/helpdesk/_components/helpdesk-home";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";

export const metadata: Metadata = { title: "Help Desk" };

// ============================================================
// Employee self-service — HR Help Desk.
// Outside the hr:read-gated /people tree so every employee can raise a ticket.
// The actions self-scope: getMyTickets() returns only the caller's tickets, and
// getHelpdeskQueue() returns rows only for agents.
// ============================================================

export default async function MyHelpdeskPage() {
  if (!FEATURES.hr || !FEATURES.hrHelpdesk) notFound();
  const session = await auth();
  if (!session?.user?.id) notFound();
  const role = session.user.role ?? "";
  const canAdmin = role === "SUPER_ADMIN" || role === "ADMIN" || hasPermission(role, "hr:admin");

  const [my, queue, categories, articles] = await Promise.all([
    getMyTickets(), getHelpdeskQueue(), getHelpdeskCategories(), getArticles(),
  ]);

  // The strip counts the tickets you raised yourself: this is the personal
  // page. The whole agent queue is counted on /people/helpdesk.
  const mine = my.mine as { status: string }[];
  const at = (st: string) => mine.filter((t) => t.status === st).length;
  const waiting = at("WAITING");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Help Desk"
        description="Ask HR a question, track your ticket or read the knowledge base."
      >
        {canAdmin && categories.length === 0 && <SeedCategoriesButton />}
        <RaiseDialog categories={categories as never} />
      </PageHeader>
      <MetricStrip>
        <StatTile label="Open tickets" value={at("OPEN")} sub="Not picked up yet" />
        <StatTile label="In progress" value={at("IN_PROGRESS")} sub="HR is working on it" />
        <StatTile label="Waiting" value={waiting} sub={waiting > 0 ? "HR needs your reply" : "Nothing needs your reply"} />
        <StatTile label="Resolved" value={at("RESOLVED") + at("CLOSED")} sub="Answered or closed" />
      </MetricStrip>
      <HelpdeskHome
        mine={my.mine as never}
        assigned={my.assigned as never}
        isAgent={my.isAgent}
        queue={queue.rows as never}
        requesters={queue.requesters as never}
        articles={articles as never}
        canAdmin={canAdmin}
      />
    </div>
  );
}
