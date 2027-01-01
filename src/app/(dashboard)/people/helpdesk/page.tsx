import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import {
  getMyTickets, getHelpdeskQueue, getHelpdeskCategories, getArticles,
} from "@/actions/hr-helpdesk.actions";
import { HelpdeskHome, RaiseDialog, SeedCategoriesButton } from "./_components/helpdesk-home";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";

export const metadata: Metadata = { title: "HR Help Desk" };

export default async function HelpdeskPage() {
  if (!FEATURES.hr || !FEATURES.hrHelpdesk) notFound();
  const session = await auth();
  if (!session?.user?.id) notFound();
  const role = session.user.role ?? "";
  const canAdmin = role === "SUPER_ADMIN" || role === "ADMIN" || hasPermission(role, "hr:admin");

  const [my, queue, categories, articles] = await Promise.all([
    getMyTickets(), getHelpdeskQueue(), getHelpdeskCategories(), getArticles(),
  ]);

  // The tiles count the tickets this page already lists: the agent queue for
  // an agent, your own tickets for everyone else.
  const counted = (my.isAgent ? queue.rows : my.mine) as { status: string }[];
  const at = (st: string) => counted.filter((t) => t.status === st).length;
  const scope = my.isAgent ? "In the agent queue" : "Raised by you";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Help Desk"
        description="Triage employee requests by service deadline and reply to open cases. Answers to common questions are in the knowledge base."
      >
        {canAdmin && categories.length === 0 && <SeedCategoriesButton />}
        <RaiseDialog categories={categories as never} />
      </PageHeader>
      <MetricStrip>
        <StatTile label="Open tickets" value={at("OPEN")} sub={scope} />
        <StatTile label="In progress" value={at("IN_PROGRESS")} sub={scope} />
        <StatTile label="Waiting" value={at("WAITING")} sub="On the person who asked" />
        <StatTile label="Resolved" value={at("RESOLVED")} sub={scope} />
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
