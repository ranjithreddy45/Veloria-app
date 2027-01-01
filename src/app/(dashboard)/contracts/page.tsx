import Link from "next/link";
import { ArrowRightIcon, PlusIcon, FileSignatureIcon } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { getContracts } from "@/actions/contract.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { ListBody, ListCard } from "@/components/ui/list-card";
import { LOOK_BUTTON_MAIN, LOOK_LINK } from "@/lib/ui/workspace-look";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { EmptyState } from "@/components/ui/empty-state";
import { ContractsTable } from "./_components/contracts-table";
import { LOOK_CARDS_INSIDE } from "@/app/(dashboard)/quotations/_components/look-cards";

export const metadata = {
  title: "Sales Contracts",
};

export default async function ContractsPage() {
  const [session, result] = await Promise.all([auth(), getContracts()]);
  // The Templates link shows for the same people whose menu lists Contract Templates.
  const canOpenTemplates =
    !!session?.user?.role && hasPermission(session.user.role, "settings:templates");

  const contracts = result.success ? result.data?.data ?? [] : [];

  // ---- Headline counts derived from existing status field (presentation only) ----
  const total = contracts.length;
  const draftCount = contracts.filter((c) => c.status === "DRAFT").length;
  const sentCount = contracts.filter((c) => c.status === "SENT").length;
  const signedCount = contracts.filter((c) => c.status === "SIGNED").length;

  return (
    <div className={`space-y-5 ${LOOK_CARDS_INSIDE}`}>
      <PageHeader
        title="Contracts"
        help={<PageHelp id="contracts" />}
        description="Prepare an agreement and follow it through to signature."
      >
        {canOpenTemplates && (
          <Link href="/settings/contract-templates" className={`${LOOK_LINK} mr-2 min-h-10 text-[13.5px]`}>
            Templates
            <ArrowRightIcon className="size-4" aria-hidden />
          </Link>
        )}
        <Link href="/contracts/new" className={`${LOOK_BUTTON_MAIN} pointer-coarse:min-h-11`}>
          <PlusIcon className="size-4" strokeWidth={2.4} aria-hidden />
          New contract
        </Link>
      </PageHeader>

      {/* The four counts, joined. */}
      <MetricStrip>
        <StatTile label="Contracts" value={total} sub="All contracts" />
        <StatTile label="Awaiting signature" value={sentCount} sub="Sent to the customer" />
        <StatTile label="Signed" value={signedCount} sub="Completed" />
        <StatTile label="Drafts" value={draftCount} sub="Not yet sent" />
      </MetricStrip>

      {contracts.length === 0 ? (
        <ListCard>
          <ListBody>
            <EmptyState
              icon={<FileSignatureIcon className="size-5" />}
              title="No contracts yet"
              description="Prepare an agreement for a booking, send it to the customer to sign, and follow it here until it is signed."
              action={
                <Link href="/contracts/new" className={`${LOOK_BUTTON_MAIN} pointer-coarse:min-h-11`}>
                  <PlusIcon className="size-4" strokeWidth={2.4} aria-hidden />
                  New contract
                </Link>
              }
            />
          </ListBody>
        </ListCard>
      ) : (
        <ContractsTable data={contracts} />
      )}
    </div>
  );
}
