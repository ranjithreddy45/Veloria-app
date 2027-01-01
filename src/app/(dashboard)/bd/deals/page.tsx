import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, PlusIcon } from "lucide-react";
import { getAcqDeals } from "@/actions/acq-deal.actions";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { MetricStrip } from "@/components/ui/metric-strip";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { StatTile } from "@/components/ui/stat-tile";
import { type AcqDealCard } from "./_components/deal-board";
import { DealsWorkspace } from "./_components/deals-workspace";

export const metadata: Metadata = { title: "Deal Board" };

export default async function BdDealsPage() {
  const result = await getAcqDeals();
  const deals = (result.success ? result.data : []) as AcqDealCard[];
  // The board renders the newest N. If there are more, SAY SO — otherwise the
  // board quietly shows fewer deals than the dashboard counts and the two
  // screens look like they disagree.
  const truncated = result.success && result.truncated === true;
  const totalDeals = result.success && typeof result.total === "number" ? result.total : deals.length;

  // Stage-count summary for the tiles above the board (display only).
  const count = (...stages: AcqDealCard["stage"][]) =>
    deals.filter((d) => stages.includes(d.stage)).length;

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <PageHeader
        title="Deal Board"
        help={<PageHelp id="bd-deals" />}
        description={
          truncated
            ? `Showing the ${deals.length} most recently updated of ${totalDeals} deals. Use Reports for figures across the whole pipeline.`
            : "Evaluate the venue, negotiate terms and collect the required sign-offs. A new deal starts as a qualified lead."
        }
      >
        {/* A BD deal is created by qualifying a lead, so "New deal" opens the
            lead capture (the proper entry to a new property acquisition). */}
        <Link href="/bd/contracts" className="inline-flex min-h-10 items-center gap-1.5 rounded-[10px] px-1 text-[13.5px] font-[630] text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          Acquisition contracts
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
        <Link href="/bd/leads?new=1" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          New deal
        </Link>
      </PageHeader>

      {/* Stage counts, joined: one line of one story, from qualified to won or lost. */}
      <MetricStrip className="sm:grid-flow-row sm:grid-cols-3 sm:gap-y-[18px] sm:max-lg:[&>*:nth-child(3n)]:border-r-0! lg:grid-flow-col lg:grid-cols-none">
        <StatTile label="Qualified" value={count("QUALIFIED")} />
        <StatTile label="Evaluation" value={count("EVALUATION", "EVALUATION_COMPLETED")} sub="Incl. completed" />
        <StatTile label="In negotiation" value={count("PROPOSAL_SENT", "NEGOTIATION", "CONTRACT_SENT")} sub="Proposal to contract" />
        <StatTile label="Signed" value={count("SIGNED")} />
        <StatTile label="Won" value={count("WON")} />
        <StatTile label="Lost" value={count("LOST")} />
      </MetricStrip>

      <DealsWorkspace deals={deals} />
    </div>
  );
}
