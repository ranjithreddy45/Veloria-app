import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/../auth";
import { getMyWorkqueue } from "@/actions/workqueue.actions";
import { PageHeader } from "@/components/layout/page-header";
import { Workqueue } from "./_components/workqueue";
import { listMyOpenHrTasks } from "@/actions/hr-ops-followup.actions";
import { MyHrTasks } from "./_components/my-hr-tasks";
import { MyHrToday } from "./_components/my-hr-today";
import { getMyHrOpsToday } from "@/actions/hr-ops-checklist.actions";
import { getMyRecruitmentPartCount } from "@/actions/hr-ops-recruitment.actions";
import { MyHiringPart } from "./_components/my-hiring-part";

export const metadata: Metadata = { title: "Workqueue" };

export default async function MyWorkPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/sign-in");
  const userName = session.user.name?.split(" ")[0] || "there";

  const [data, hrTasks, hrToday, hiring] = await Promise.all([getMyWorkqueue(), listMyOpenHrTasks().catch(() => []), getMyHrOpsToday().catch(() => ({ checklist: null, eod: null })), getMyRecruitmentPartCount().catch(() => 0)]);

  return (
    <div className="space-y-6">
      <PageHeader
        aura
        title="Workqueue"
        eyebrow="My work · Today & overdue"
        description="Everything assigned to you — tasks, leads and bookings — in one focused worklist."
      />
      <MyHrToday data={hrToday} />
      <MyHiringPart count={hiring} />
      <MyHrTasks rows={hrTasks} />
      {data ? (
        <Workqueue data={data} userName={userName} />
      ) : (
        <p className="text-sm text-muted-foreground">Couldn&apos;t load your workqueue.</p>
      )}
    </div>
  );
}
