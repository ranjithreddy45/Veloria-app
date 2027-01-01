import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, Building2 } from "lucide-react";
import { getHallOwners } from "@/actions/hall-owner.actions";
import { computeAnnualPipeline } from "@/lib/acq/pipeline";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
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

  return (
    <div className="space-y-5">
      <PageHeader
        title="Hall owners"
        help={<PageHelp id="owners" />}
        eyebrow={
          <div className="flex items-center gap-3">
            <span className="text-foreground/80">
              <span className="font-semibold tabular-nums">{owners.length}</span> owners
            </span>
            {pipelineValue > 0 && (
              <>
                <span className="h-3 w-px bg-border" />
                <span className="text-foreground/80">
                  <span className="font-semibold tabular-nums">{fmtCr(pipelineValue)}</span> annual lease pipeline
                </span>
              </>
            )}
            {notAnnualized > 0 && (
              <span className="text-muted-foreground/80" title="Revenue-share / management-fee owners with no fixed monthly guarantee — no revenue base on record to annualize honestly.">
                +{notAnnualized} owner{notAnnualized === 1 ? "" : "s"} (not annualized)
              </span>
            )}
          </div>
        }
        description="Acquire and onboard hall owners who partner with Veloria Grand."
      >
        <Link href="/owners/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          New owner
        </Link>
      </PageHeader>

      {owners.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-[17px] border border-border bg-card shadow-[0_3px_9px_#462b3605,0_1px_2px_#44233304] py-16 text-center">
          <span className="mb-1 flex size-12 items-center justify-center rounded-2xl bg-violet-100 text-violet-600 dark:bg-violet-950/50 dark:text-violet-300">
            <Building2 className="size-6" strokeWidth={1.5} />
          </span>
          <p className="text-body font-medium text-foreground">No hall owners yet</p>
          <p className="max-w-md text-detail text-muted-foreground">
            Add prospective hall owners to start building your B2B acquisition pipeline.
          </p>
        </div>
      ) : (
        <OwnersWorkspace owners={owners} />
      )}
    </div>
  );
}
