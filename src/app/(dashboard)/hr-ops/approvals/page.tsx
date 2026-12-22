import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import { getApprovalCentre, getMyHrOpsPrefs } from "@/actions/hr-ops-followup.actions";
import { getRecruitmentQueueCount } from "@/actions/hr-ops-recruitment.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { EmailSwitch } from "./_components/email-switch";

export const metadata: Metadata = { title: "HR approvals" };

const waited = (iso: string) => {
  const h = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 3_600_000));
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d ${h % 24} h`;
};

// One queue for everything waiting on this person's decision (spec 4.3):
// deadline requests and verifications, oldest first, with how long each has
// waited and when it is due. Each item escalates like a task if it waits too long.
export default async function HrApprovalsPage() {
  const [res, prefs, recruitment] = await Promise.all([getApprovalCentre(), getMyHrOpsPrefs(), getRecruitmentQueueCount()]);
  const back = (
    <Button asChild variant="outline" size="sm" className="gap-1.5">
      <Link href="/hr-ops/tasks"><ArrowLeft className="size-4" /> HR tasks</Link>
    </Button>
  );
  return (
    <div className="space-y-6">
      <PageHeader title="HR approvals" description="Everything waiting for your decision, oldest first. Each has a due time and escalates if it waits too long." actions={back} />
      {!res.success ? (
        <EmptyState tone="warning" title="Not available" description={res.error} />
      ) : res.data.items.length === 0 ? (
        // "Nothing waiting" only when nothing is waiting anywhere: not above a count of leave or recruitment items.
        recruitment === 0 && res.data.elsewhere.leaveApprovals === 0 ? (
          <EmptyState tone="success" icon={<CheckCircle2 className="size-6" />} title="Nothing waiting for you" description="Deadline requests and verifications you can decide will appear here." />
        ) : (
          <p className="text-detail text-muted-foreground">No deadline requests or task verifications are waiting for you.</p>
        )
      ) : (
        <div className="space-y-2">
          {res.data.items.map((i) => (
            <Link key={`${i.kind}-${i.id}`} href={`/hr-ops/tasks/${i.taskId}`} className="block rounded-xl border bg-card p-4 transition hover:border-primary/40">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill label={i.kind} hue={i.kind === "Verification" ? "violet" : "amber"} size="xs" />
                {i.overdue && <StatusPill label="Past due" hue="red" size="xs" />}
                <span className="font-medium">{i.code} · {i.title}</span>
              </div>
              <div className="mt-1 text-detail text-muted-foreground">
                Waiting {waited(i.waitingSince)} · due {fmtIst(i.dueAt)}{i.kind === "Deadline request" ? ` · asked for ${fmtIst(i.detail.replace("New deadline asked: ", ""))}` : ""}
              </div>
            </Link>
          ))}
        </div>
      )}
      {res.success && res.data.elsewhere.leaveApprovals > 0 && (
        <p className="text-body">
          You also have {res.data.elsewhere.leaveApprovals} leave request{res.data.elsewhere.leaveApprovals === 1 ? "" : "s"} to decide —{" "}
          <Link className="underline" href="/me/team-requests">Team requests</Link>.
        </p>
      )}
      {recruitment > 0 && (
        <p className="text-body">
          Recruitment: {recruitment} item{recruitment === 1 ? "" : "s"} waiting for you (requisitions, offer approvals, possible conflicts) —{" "}
          <Link className="underline" href="/hr-ops/recruitment/approvals">Recruitment approvals</Link>.
        </p>
      )}
      {prefs.success && (
        <Card>
          <CardHeader><CardTitle className="text-copy">Your HR-ops messages</CardTitle></CardHeader>
          <CardContent><EmailSwitch initial={prefs.data.email} /></CardContent>
        </Card>
      )}
    </div>
  );
}
