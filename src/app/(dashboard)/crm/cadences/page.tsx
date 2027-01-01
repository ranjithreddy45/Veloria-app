import type { Metadata } from "next";
import { getCadences } from "@/actions/cadence.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { CARDS_IN_LOOK } from "@/app/(dashboard)/contacts/_components/page-look";
import { CadencesTable } from "./_components/cadences-table";

export const metadata: Metadata = { title: "Sales Cadences" };

export default async function CadencesPage() {
  const result = await getCadences();
  const cadences = result.success ? result.data : [];

  return (
    <div className={`space-y-6 ${CARDS_IN_LOOK}`}>
      <PageHeader
        title="Sales cadences"
        description="Automated outreach sequences for leads and contacts."
        help={<PageHelp id="cadences" />}
      />

      {/* Cadences Table */}
      <CadencesTable cadences={cadences} />
    </div>
  );
}
