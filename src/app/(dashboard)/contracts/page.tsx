import Link from "next/link";
import {
  PlusIcon,
  FileSignatureIcon,
  SendIcon,
  CheckCircle2Icon,
  PencilIcon,
} from "lucide-react";
import { getContracts } from "@/actions/contract.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { ListBody, ListCard } from "@/components/ui/list-card";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { ContractsTable } from "./_components/contracts-table";
import { LOOK_CARDS_INSIDE } from "@/app/(dashboard)/quotations/_components/look-cards";

export const metadata = {
  title: "Sales Contracts",
};

export default async function ContractsPage() {
  const result = await getContracts();

  const contracts = result.success ? result.data?.data ?? [] : [];

  // ---- Headline counts derived from existing status field (presentation only) ----
  const total = contracts.length;
  const draftCount = contracts.filter((c) => c.status === "DRAFT").length;
  const sentCount = contracts.filter((c) => c.status === "SENT").length;
  const signedCount = contracts.filter((c) => c.status === "SIGNED").length;

  return (
    <div className={`space-y-6 ${LOOK_CARDS_INSIDE}`}>
      <PageHeader
        title="Sales contracts"
        help={<PageHelp id="contracts" />}
        description="Manage contracts, send for signatures, and track signing status."
      >
        <Link href="/contracts/new" className={`${LOOK_BUTTON_MAIN} pointer-coarse:min-h-11`}>
          <PlusIcon className="size-4" strokeWidth={2.4} aria-hidden />
          New contract
        </Link>
      </PageHeader>

      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="Total"
          value={total}
          accent="gold"
          icon={<FileSignatureIcon className="size-4" />}
          sub="All contracts"
        />
        <StatTile
          label="Drafts"
          value={draftCount}
          accent="amber"
          icon={<PencilIcon className="size-4" />}
          sub="Not yet sent"
        />
        <StatTile
          label="Sent"
          value={sentCount}
          accent="blue"
          icon={<SendIcon className="size-4" />}
          sub="Awaiting signature"
        />
        <StatTile
          label="Signed"
          value={signedCount}
          accent="emerald"
          icon={<CheckCircle2Icon className="size-4" />}
          sub="Completed"
        />
      </div>

      {contracts.length === 0 ? (
        <ListCard>
          <ListBody>
            <EmptyState
              icon={<FileSignatureIcon className="size-5" />}
              title="No contracts yet"
              description="Create your first contract to send for signatures and track signing status."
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
