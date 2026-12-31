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

  return (
    <div className="space-y-6">
      <PageHeader
        title="My approvals"
        help={<PageHelp id="approvals" />}
        description="Review and manage approval requests assigned to you."
      />

      {/* ONE list card: the status tabs, then that tab's rows. */}
      <RememberedTabs
        name="approvals:status-tab"
        values={["pending", "approved", "rejected", "all"]}
        defaultValue="pending"
      >
        <ListCard>
          <ListTabsList aria-label="Approvals by status">
            <ListTabsTrigger value="pending" count={pending.length + pendingQuotes.length}>
              Pending
            </ListTabsTrigger>
            <ListTabsTrigger value="approved">Approved</ListTabsTrigger>
            <ListTabsTrigger value="rejected">Rejected</ListTabsTrigger>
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
