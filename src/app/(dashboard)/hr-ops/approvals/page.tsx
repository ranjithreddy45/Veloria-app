import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import { getApprovalCentre, getMyHrOpsPrefs } from "@/actions/hr-ops-followup.actions";
import { getRecruitmentQueueCount } from "@/actions/hr-ops-recruitment.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { EmailSwitch } from "./_components/email-switch";
import { LOOK_BUTTON, LOOK_CARD } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "To decide" };

const waited = (iso: string) => {
  const h = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 3_600_000));
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d ${h % 24} h`;
};

// One queue for everything waiting on this person's decision (spec 4.3):
// time requests and tasks to check, oldest first, with how long each has
// waited and when it is due. Each item escalates like a task if it waits too long.
// With the simple home switched on, the one "To decide" inbox replaces this page
// (old notification links keep working through the redirect).
export default async function HrApprovalsPage() {
  // Outside any try/catch: redirect() works by throwing.
  if (await isHrOpsFlagOn("simple_home")) redirect("/hr-ops/decide");
  const [res, prefs, recruitment] = await Promise.all([getApprovalCentre(), getMyHrOpsPrefs(), getRecruitmentQueueCount()]);
  const back = (
    <Link href="/hr-ops/tasks" className={LOOK_BUTTON}><ArrowLeft className="size-4" /> Tasks</Link>
  );
  return (
    <div className="space-y-6">
      <PageHeader title="To decide" description="Everything waiting for your decision, oldest first. Each has a due time and is sent up to management if it waits too long." actions={back} />
      {!res.success ? (
        <EmptyState tone="warning" title="Not available" description={res.error} />
      ) : res.data.items.length === 0 ? (
        // "Nothing waiting" only when nothing is waiting anywhere: not above a count of leave or recruitment items.
        recruitment === 0 && res.data.elsewhere.leaveApprovals === 0 ? (
          <EmptyState tone="success" icon={<CheckCircle2 className="size-6" />} title="Nothing waiting for you" description="Requests for more time and finished tasks for you to check will appear here." />
        ) : (
          <p className="text-detail text-muted-foreground">No requests for more time or tasks to check are waiting for you.</p>
        )
      ) : (
        <div className={`divide-y divide-border overflow-hidden ${LOOK_CARD}`}>
          {res.data.items.map((i) => (
            <Link key={`${i.kind}-${i.id}`} href={`/hr-ops/tasks/${i.taskId}`} className="block px-5 py-3.5 transition-colors hover:bg-muted/40">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill label={i.kind === "Verification" ? "Task to check" : "More time"} hue={i.kind === "Verification" ? "violet" : "amber"} size="xs" />
                {i.overdue && <StatusPill label="Overdue" hue="red" size="xs" />}
                <span className="font-semibold">{i.code} · {i.title}</span>
              </div>
              <div className="mt-1 text-detail text-muted-foreground">
                Waiting {waited(i.waitingSince)} · decide by {fmtIst(i.dueAt)}{i.kind === "Deadline request" ? ` · asks for a new deadline: ${fmtIst(i.detail.replace("New deadline asked: ", ""))}` : ""}
              </div>
            </Link>
          ))}
        </div>
      )}
      {res.success && res.data.elsewhere.leaveApprovals > 0 && (
        <p className="text-body">
          You also have {res.data.elsewhere.leaveApprovals} leave request{res.data.elsewhere.leaveApprovals === 1 ? "" : "s"} to decide —{" "}
          <Link className="font-semibold text-primary hover:underline" href="/me/team-requests">Team requests</Link>.
        </p>
      )}
      {recruitment > 0 && (
        <p className="text-body">
          Hiring: {recruitment} item{recruitment === 1 ? "" : "s"} waiting for you (hiring decisions and interview feedback) —{" "}
          <Link className="font-semibold text-primary hover:underline" href="/hr-ops/recruitment/approvals">Hiring decisions</Link> and{" "}
          <Link className="font-semibold text-primary hover:underline" href="/hr-ops/recruitment/my-part">My hiring tasks</Link>.
        </p>
      )}
      {prefs.success && (
        <Card>
          <CardHeader><CardTitle className="text-copy">Your HR messages</CardTitle></CardHeader>
          <CardContent><EmailSwitch initial={prefs.data.email} /></CardContent>
        </Card>
      )}
    </div>
  );
}
