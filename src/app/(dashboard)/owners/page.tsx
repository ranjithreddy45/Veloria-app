import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, Building2 } from "lucide-react";
import { getHallOwners } from "@/actions/hall-owner.actions";
import { computeAnnualPipeline } from "@/lib/acq/pipeline";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_CARD } from "@/lib/ui/workspace-look";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { OwnersWorkspace, type OwnerItem } from "./_components/owners-workspace";

export const metadata: Metadata = { title: "Hall Owners" };

function fmtCr(n: number): string {
  if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)} Cr`;
  if (n >= 100000) return `₹${(n / 100000).toFixed(1)} L`;
  return `₹${n.toLocaleString("en-IN")}`;
}

export default async function HallOwnersPage() {
  const result = await getHallOwners();
  const owners = (result.success && result.data ? result.data : []) as OwnerItem[];

  // O-8: annualize per commercial model (lease/floor) and disclose owners that
  // can't be honestly annualized rather than silently summing them as ₹0.
  const { total: pipelineValue, notAnnualized } = computeAnnualPipeline(owners);

  const summary = (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>
        <b className="font-[620] tabular-nums text-foreground">{owners.length}</b> {owners.length === 1 ? "owner" : "owners"}
      </span>
      {pipelineValue > 0 && (
        <>
          <span className="h-3 w-px bg-border" aria-hidden />
          <span>
            <b className="font-[620] tabular-nums text-foreground">{fmtCr(pipelineValue)}</b> annual lease pipeline
          </span>
        </>
      )}
      {notAnnualized > 0 && (
        <span title="Revenue-share and management-fee owners with no fixed monthly guarantee: there is no revenue on record to work a yearly figure from.">
          +{notAnnualized} owner{notAnnualized === 1 ? "" : "s"} (not annualized)
        </span>
      )}
    </span>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Hall Owners"
        help={<PageHelp id="owners" />}
        description="Track partners from initial contact to inspection, signing and onboarding."
      >
        <Link href="/owners/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          Add owner
        </Link>
      </PageHeader>

      {owners.length === 0 ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<Building2 />}
            title="No hall owners yet"
            description="Add the first hall owner you are talking to. They start as a prospect and move stage by stage to onboarded."
            action={
              <Link href="/owners/new" className={LOOK_BUTTON}>
                <PlusIcon className="size-4" aria-hidden />
                Add owner
              </Link>
            }
          />
        </div>
      ) : (
        <OwnersWorkspace owners={owners} summary={summary} />
      )}
    </div>
  );
}
