import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/../auth";
import { sessionAllows } from "@/lib/permission-claims";
import { getVenueCrmOverview } from "@/actions/venue-crm.actions";
import { istYearMonth } from "@/lib/crm-venue/targets";
import { PageHeader } from "@/components/layout/page-header";
import { CardContent } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
import { VenueCrmManager } from "./_components/venue-crm-manager";

export const metadata: Metadata = { title: "Venue CRMs & targets | Settings" };
export const dynamic = "force-dynamic";

// ============================================================
// /settings/venue-crm — allocate each venue's Customer Relationship Manager
// and set the venue's monthly targets. Gated on settings:venues (middleware
// route rule + this page + every action).
// ============================================================

function parseMonth(raw: string | string[] | undefined, fallback: { year: number; month: number }) {
  const s = Array.isArray(raw) ? raw[0] : raw;
  const m = s ? /^(\d{4})-(\d{2})$/.exec(s) : null;
  if (!m) return fallback;
  const year = Number(m[1]);
  const month = Number(m[2]);
  return month >= 1 && month <= 12 ? { year, month } : fallback;
}

export default async function VenueCrmPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth();
  if (!sessionAllows(session, "settings:venues")) redirect("/not-authorized");

  const sp = await searchParams;
  const { year, month } = parseMonth(sp.month, istYearMonth(new Date()));
  const res = await getVenueCrmOverview(year, month);

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title="Venue CRMs & targets"
        description="Each venue has one Customer Relationship Manager, who sees and works Sales and Operations for that venue only. Set the venue's targets for each month; the CRM sees progress on their home page."
      />
      {res.success ? (
        <VenueCrmManager data={res.data} />
      ) : (
        <Card>
          <CardContent className="py-10 text-center text-body text-muted-foreground">{res.error}</CardContent>
        </Card>
      )}
    </div>
  );
}
