import { notFound } from "next/navigation";
import { auth } from "@/../auth";
import { getAcqDeal } from "@/actions/acq-deal.actions";
import { getAcqConfig } from "@/lib/acq/config";
import { PageHeader } from "@/components/layout/page-header";
import { DealDetail, type AcqDealDetail } from "./_components/deal-detail";

export default async function BdDealDetailPage({
  params,
}: {
  params: Promise<{ dealId: string }>;
}) {
  const { dealId } = await params;
  const [result, session, cfg] = await Promise.all([getAcqDeal(dealId), auth(), getAcqConfig()]);
  if (!result.success) notFound();

  const deal = result.data as AcqDealDetail;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={deal.name} description={`${deal.propertyName} · ${deal.locality}`} />
      <DealDetail
        deal={deal}
        userRole={session?.user?.role}
        evalPassThreshold={cfg.EVALUATION_PASS_THRESHOLD}
        largeDealThreshold={cfg.LARGE_DEAL_SIGNOFF_VALUE}
      />
    </div>
  );
}
