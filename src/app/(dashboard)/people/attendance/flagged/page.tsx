import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { getFlaggedPunches, getAttendanceDecisionLog } from "@/actions/hr-attendance.actions";
import { FlaggedQueue, DecisionLog } from "./_components/flagged-queue";
import { LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Attendance review" };

export default async function FlaggedCheckinsPage() {
  if (!FEATURES.hr || !FEATURES.hrAttendance) notFound();
  const session = await auth();
  const role = session?.user?.role ?? "";
  if (!hasPermission(role, "hr:read")) redirect("/people");

  // Clearing a flag is an HR-privileged action; read-only users see the queue
  // but can't resolve anything.
  const canClear = hasPermission(role, "hr:write") || hasPermission(role, "hr:admin");

  const [punches, log] = await Promise.all([getFlaggedPunches(), getAttendanceDecisionLog(7)]);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={ShieldAlert}
        accent="amber"
        title="Attendance review"
        description="Punches the system couldn't verify, punches away from the office waiting for approval, and days entered by hand. Look at the photos, check an away day with the person's manager, then approve, reject or clear. Nobody decides their own."
      />
      <FlaggedQueue punches={punches} canClear={canClear} />
      <section className="space-y-3">
        <h2 className={LOOK_CARD_TITLE}>Who decided what (last 7 days)</h2>
        <DecisionLog rows={log.rows} byDecider={log.byDecider} />
      </section>
    </div>
  );
}
