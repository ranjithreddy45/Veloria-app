import type { Metadata } from "next";
import {
  getMyPendingApprovals,
  getApprovalHistory,
} from "@/actions/approval.actions";
import { getPendingQuoteApprovals } from "@/actions/sales-quotation.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { ApprovalQueue } from "./_components/approval-queue";
import { PendingQuoteApprovals } from "./_components/pending-quote-approvals";
import { TabsContent } from "@/components/ui/tabs";
import { ListBody, ListCard, ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { RememberedTabs } from "@/components/view-memory/remembered-tabs";
import { StatTile } from "@/components/ui/stat-tile";

export const metadata: Metadata = { title: "My Approvals" };

export default async function ApprovalsPage() {
  const [pendingResult, approvedResult, rejectedResult, allResult, quoteResult] =
    await Promise.all([
      getMyPendingApprovals(),
      getApprovalHistory({ status: "APPROVED", limit: 50 }),
      getApprovalHistory({ status: "REJECTED", limit: 50 }),
      getApprovalHistory({ limit: 50 }),
      getPendingQuoteApprovals(),
    ]);

  const pending = pendingResult.success ? pendingResult.data : [];
  const approved = approvedResult.success ? approvedResult.data.requests : [];
  const rejected = rejectedResult.success ? rejectedResult.data.requests : [];
  const all = allResult.success ? allResult.data.requests : [];
  const pendingQuotes = quoteResult.success ? quoteResult.data : [];
  // The tiles and the tabs show the full counts; the lists below hold the latest 50 of each.
  const approvedTotal = approvedResult.success ? approvedResult.data.pagination.total : 0;
  const rejectedTotal = rejectedResult.success ? rejectedResult.data.pagination.total : 0;
  const pendingTotal = pending.length + pendingQuotes.length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Approvals"
        help={<PageHelp id="approvals" />}
        description="Review commercial exceptions and quotations waiting for your decision."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-4">
        <StatTile
          label="Pending"
          value={pendingTotal}
          sub={pendingTotal === 0 ? "Nothing waiting for you" : pendingQuotes.length > 0 ? `${pendingQuotes.length} quotation${pendingQuotes.length === 1 ? "" : "s"} among them` : "Waiting for your decision"}
        />
        <StatTile label="Approved" value={approvedTotal} sub="Requests approved so far" />
        <StatTile label="Rejected" value={rejectedTotal} sub="Requests sent back" className="max-lg:col-span-2" />
      </div>

      {/* ONE list card: the status tabs, then that tab's rows. */}
      <RememberedTabs
        name="approvals:status-tab"
        values={["pending", "approved", "rejected", "all"]}
        defaultValue="pending"
      >
        <ListCard>
          <ListTabsList aria-label="Approvals by status">
            <ListTabsTrigger value="pending" count={pendingTotal}>
              Pending
            </ListTabsTrigger>
            <ListTabsTrigger value="approved" count={approvedTotal}>
              Approved
            </ListTabsTrigger>
            <ListTabsTrigger value="rejected" count={rejectedTotal}>
              Rejected
            </ListTabsTrigger>
            <ListTabsTrigger value="all">All</ListTabsTrigger>
          </ListTabsList>

          <ListBody className="md:border-t-0">
            <TabsContent value="pending">
              <PendingQuoteApprovals quotes={pendingQuotes} />
              <ApprovalQueue requests={pending} showActions hideEmpty={pendingQuotes.length > 0} />
            </TabsContent>

            <TabsContent value="approved">
              <ApprovalQueue requests={approved} showActions={false} />
            </TabsContent>

            <TabsContent value="rejected">
              <ApprovalQueue requests={rejected} showActions={false} />
            </TabsContent>

            <TabsContent value="all">
              <ApprovalQueue requests={all} showActions={false} />
            </TabsContent>
          </ListBody>
        </ListCard>
      </RememberedTabs>
    </div>
  );
}
