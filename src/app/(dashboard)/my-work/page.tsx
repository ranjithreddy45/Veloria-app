import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { auth } from "@/../auth";
import { getMyWorkqueue } from "@/actions/workqueue.actions";
import { PageHeader } from "@/components/layout/page-header";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { Workqueue } from "./_components/workqueue";
import { listMyOpenHrTasks } from "@/actions/hr-ops-followup.actions";
import { MyHrTasks } from "./_components/my-hr-tasks";
import { MyHrToday } from "./_components/my-hr-today";
import { getMyHrOpsToday } from "@/actions/hr-ops-checklist.actions";
import { getMyHiringWaiting } from "@/actions/hr-ops-recruitment.actions";
import { MyHiringPart } from "./_components/my-hiring-part";

export const metadata: Metadata = { title: "Workqueue" };

export default async function MyWorkPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/sign-in");
  const userName = session.user.name?.split(" ")[0] || "there";

  const [data, hrTasks, hrToday, hiring] = await Promise.all([getMyWorkqueue(), listMyOpenHrTasks().catch(() => []), getMyHrOpsToday().catch(() => ({ checklist: null, eod: null })), getMyHiringWaiting().catch(() => null)]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workqueue"
        description="Everything assigned to you, today and overdue: tasks, leads and bookings."
      >
        {/* The three shortcuts that used to sit in a strip under the number tiles. */}
        {[
          { href: "/leads", label: "My leads" },
          { href: "/bookings", label: "My bookings" },
          { href: "/tasks", label: "All tasks" },
        ].map((l) => (
          <Link key={l.href} href={l.href} className={`${LOOK_BUTTON} max-sm:flex-1 max-sm:px-2.5`}>
            {l.label}
            <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden />
          </Link>
        ))}
      </PageHeader>
      <MyHrToday data={hrToday} />
      <MyHiringPart waiting={hiring} />
      <MyHrTasks rows={hrTasks} />
      {data ? (
        <Workqueue data={data} userName={userName} />
      ) : (
        <p className="text-sm text-muted-foreground">Couldn&apos;t load your workqueue.</p>
      )}
    </div>
  );
}
