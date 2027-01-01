import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/list-card";
import { StatTile } from "@/components/ui/stat-tile";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { StatusPill } from "@/components/shared/status-pill";
import { getApprovalCentre, getMyHrOpsPrefs } from "@/actions/hr-ops-followup.actions";
import { getRecruitmentQueueCount } from "@/actions/hr-ops-recruitment.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { EmailSwitch } from "./_components/email-switch";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "HR approvals" };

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
    <Link href="/hr-ops/tasks" className={LOOK_BUTTON}><ArrowLeft className="size-4" /> HR tasks</Link>
  );
  return (
    <div className="space-y-6">
      <PageHeader title="HR approvals" description="Everything waiting for your decision, oldest first. Each has a due time and is sent up to management if it waits too long." actions={back} />
      {/* The design's tile row: the page's own counts, and the two other places a decision can wait. */}
      {res.success && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          <StatTile label="Waiting for you" value={res.data.items.length} sub="Tasks to check, more time" />
          <StatTile label="Overdue" value={res.data.items.filter((i) => i.overdue).length} sub="Past the decide-by time" />
          <StatTile label="Leave requests" value={res.data.elsewhere.leaveApprovals} sub="Decide in Team requests" href="/me/team-requests" />
          <StatTile label="Hiring" value={recruitment} sub="Decisions and feedback" href="/hr-ops/recruitment/approvals" />
        </div>
      )}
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
        <SectionCard
          title="Requests"
          action={<span className="text-[12.5px] text-muted-foreground">{res.data.items.length} waiting, longest first</span>}
          flush
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Request</TableHead>
                <TableHead>Waiting</TableHead>
                <TableHead>Decide by</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-[34px]"><span className="sr-only">Open</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {res.data.items.map((i) => (
                <TableRow key={`${i.kind}-${i.id}`}>
                  <TableCell>
                    <RowTitle
                      href={`/hr-ops/tasks/${i.taskId}`}
                      sub={i.kind === "Deadline request" ? `Asks for a new deadline: ${fmtIst(i.detail.replace("New deadline asked: ", ""))}` : "Finished, for you to check"}
                    >
                      {i.code} · {i.title}
                    </RowTitle>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{waited(i.waitingSince)}</TableCell>
                  <TableCell className="whitespace-nowrap">{fmtIst(i.dueAt)}</TableCell>
                  <TableCell>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <StatusPill label={i.kind === "Verification" ? "Task to check" : "More time"} hue={i.kind === "Verification" ? "blue" : "amber"} size="xs" />
                      {i.overdue && <StatusPill label="Overdue" hue="red" size="xs" />}
                    </span>
                  </TableCell>
                  <TableRowChevron href={`/hr-ops/tasks/${i.taskId}`} label={`Open ${i.code}`} />
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>
      )}
      {recruitment > 0 && (
        <p className="text-body">
          Hiring: {recruitment} item{recruitment === 1 ? "" : "s"} waiting for you (hiring decisions and interview feedback) —{" "}
          <Link className="font-semibold text-primary hover:underline" href="/hr-ops/recruitment/approvals">Hiring decisions</Link> and{" "}
          <Link className="font-semibold text-primary hover:underline" href="/hr-ops/recruitment/my-part">My part in hiring</Link>.
        </p>
      )}
      {prefs.success && (
        <SectionCard title="Your HR messages">
          <EmailSwitch initial={prefs.data.email} />
        </SectionCard>
      )}
    </div>
  );
}
