import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getHrOpsContext } from "@/lib/hr-ops/server/context";
import { getMyDecisions } from "@/lib/hr-ops/server/decisions";
import { DecideList } from "./_components/decide-list";

export const metadata: Metadata = { title: "To decide" };

// Release 2 (UX_REDESIGN_PROPOSAL 4.2): one list of everything waiting on this
// person's decision, with one count. Open to anyone signed in: each source
// applies its own access rule, so the list is simply empty for someone with
// nothing to decide.
export default async function DecidePage() {
  const ctx = await getHrOpsContext();
  if (!ctx) {
    return (
      <div className="space-y-6">
        <PageHeader title="To decide" />
        <EmptyState tone="warning" title="Sign in to see what is waiting for you" />
      </div>
    );
  }
  const { rows, elsewhere } = await getMyDecisions(ctx.viewer);
  const count = rows.length;
  const leave = elsewhere.leaveApprovals;
  return (
    <div className="space-y-6">
      <PageHeader
        title="To decide"
        description={count === 0 ? "Everything waiting for your decision shows here." : `${count} ${count === 1 ? "thing is" : "things are"} waiting for you. Overdue first, then oldest first.`}
      />
      {count === 0 && leave === 0 ? (
        <EmptyState tone="success" title="Nothing waiting for you. 🎉" description="When someone needs your decision, it shows here and you get a notification." />
      ) : (
        <DecideList rows={rows} />
      )}
      {leave > 0 && (
        <p className="text-body">
          You also have {leave} leave request{leave === 1 ? "" : "s"} to decide in{" "}
          <Link className="font-medium underline" href="/me/team-requests">Team requests</Link>.
        </p>
      )}
    </div>
  );
}
