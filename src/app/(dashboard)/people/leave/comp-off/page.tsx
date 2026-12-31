import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { getMyCompOffs, getCompOffAdmin } from "@/actions/hr-compoff.actions";
import { CompOffHome } from "./_components/comp-off-home";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Comp-off" };

export default async function CompOffPage() {
  if (!FEATURES.hr || !FEATURES.hrLeave) notFound();
  const session = await auth();
  const role = session?.user?.role ?? "";
  const canManage = hasPermission(role, "hr:write");

  const [mine, admin] = await Promise.all([
    getMyCompOffs(),
    canManage ? getCompOffAdmin() : Promise.resolve(null),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Comp-off"
        description="Worked a holiday or weekend? That day is banked as a comp-off you can take off later. HR grants them; you redeem when you want the day back."
      >
        <Link href="/people/leave" className={LOOK_BUTTON}><CalendarDays className="size-4 text-blue-600" aria-hidden /> Back to Leave</Link>
      </PageHeader>

      <CompOffHome
        mine={mine as never}
        admin={admin as never}
        canManage={canManage}
      />
    </div>
  );
}
