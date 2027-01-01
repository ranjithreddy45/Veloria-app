import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { getHolidaysAdmin } from "@/actions/hr-leave.actions";
import { AddHolidayButton, HolidaysAdmin, type Holiday } from "./_components/holidays-admin";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Holidays" };

export default async function HolidaysPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  if (!FEATURES.hr || !FEATURES.hrLeave) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:admin")) redirect("/people/leave");

  const { year } = await searchParams;
  const parsed = Number(year);
  const selectedYear = Number.isInteger(parsed) && parsed > 2000 && parsed < 3000
    ? parsed
    : new Date().getUTCFullYear();

  const rows = await getHolidaysAdmin(selectedYear);
  const holidays: Holiday[] = rows.map((h) => ({
    id: h.id,
    name: h.name,
    date: new Date(h.date).toISOString().slice(0, 10),
    year: h.year,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Holidays"
        description="Keep public holidays up to date for leave calculations."
      >
        <Link href="/people/leave" className={LOOK_BUTTON}>
          <ArrowLeft className="size-4" aria-hidden /> Back to leave
        </Link>
        <AddHolidayButton year={selectedYear} />
      </PageHeader>
      <HolidaysAdmin holidays={holidays} year={selectedYear} />
    </div>
  );
}
