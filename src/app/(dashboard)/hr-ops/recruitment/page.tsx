import type { Metadata } from "next";
import Link from "next/link";
import { AlarmClock, Briefcase, Hourglass, Inbox, Settings2, UserCheck, Users } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { StatTile } from "@/components/ui/stat-tile";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { getRequisitions, type RequisitionRow } from "@/actions/hr-ops-recruitment.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { RaiseRequisitionButton } from "./_components/raise-dialog";

export const metadata: Metadata = { title: "Hiring requests" };

const STATUS_HUE: Record<string, Hue> = { RAISED: "amber", APPROVED: "sky", JD_FINALISED: "sky", PUBLISHED: "indigo", SOURCING: "violet", ON_HOLD: "slate", FILLED: "emerald", CANCELLED: "neutral" };

function DaysLeft({ r }: { r: RequisitionRow }) {
  if (!r.next) return <span className="text-muted-foreground">—</span>;
  const d = r.next.daysLeft;
  const text = r.next.breached ? `${Math.max(1, -d)} d over` : d === 0 ? "due today" : `${d} d left`;
  return (
    <span className={r.next.breached ? "font-medium text-destructive" : d <= 1 ? "font-medium text-amber-600" : ""}>
      {r.next.label}: {text}
    </span>
  );
}

// Every open position as a requisition: its band deadlines, who owns them,
// how far over they are, whether hiring has gone quiet, and how much time
// management's own decisions have cost (spec 6.2, AC 9).
export default async function RecruitmentPage() {
  const res = await getRequisitions();
  const v = res.success ? res.data.viewer : null;
  // One name for everyone (glossary: "Requisition / Recruitment accountability" → "Hiring request / Hiring").
  // Department heads and other non-hiring readers still see only their own requests, without the hiring team's tools.
  const title = "Hiring requests";
  const actions = (
    <div className="flex flex-wrap gap-2">
      <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/recruitment/approvals"><Inbox className="size-4" /> Hiring decisions</Link></Button>
      <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/recruitment/my-part"><UserCheck className="size-4" /> My hiring tasks</Link></Button>
      {v?.isHiringTeam && <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/recruitment/bench"><Users className="size-4" /> Bench</Link></Button>}
      {v?.isHiringTeam && <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/recruitment/settings"><Settings2 className="size-4" /> Deadlines per band</Link></Button>}
      {v?.canOpenAts && <Button asChild variant="ghost" size="sm" className="gap-1.5"><Link href="/recruitment"><Briefcase className="size-4" /> Recruitment (ATS)</Link></Button>}
      {res.success && res.data.raise && <RaiseRequisitionButton options={res.data.raise} />}
    </div>
  );
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title={title} eyebrow="HR" description="Hiring requests, their deadlines, management's time to decide, and fair-hiring checks." />
        <EmptyState
          tone="warning"
          title="Couldn't open hiring requests"
          description={res.error}
          action={res.error.includes("My part") ? <Button asChild variant="outline" size="sm"><Link href="/hr-ops/recruitment/my-part">Open My hiring tasks</Link></Button> : undefined}
        />
      </div>
    );
  }
  const rows = res.data.rows;
  const running = rows.filter((r) => ["APPROVED", "JD_FINALISED", "PUBLISHED", "SOURCING"].includes(r.status));
  const late = running.filter((r) => r.delays.length).length;
  const quiet = running.filter((r) => r.inactive).length;
  const waiting = rows.filter((r) => r.status === "RAISED").length;
  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        eyebrow="HR"
        description={v?.isHiringTeam ? "Every open position with its band deadlines, owner, delays and the time management's decisions took." : "Positions for your department: raise a hiring request, see whether management approved it, and follow its deadlines."}
        actions={actions}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Running" value={running.length} accent="indigo" icon={<Briefcase className="size-4" />} />
        <StatTile label="Past a deadline" value={late} accent={late ? "red" : "emerald"} icon={<AlarmClock className="size-4" />} />
        <StatTile label="No recent activity" value={quiet} accent={quiet ? "amber" : "emerald"} icon={<Hourglass className="size-4" />} />
        <StatTile label="Waiting for approval" value={waiting} accent={waiting ? "amber" : "slate"} icon={<Inbox className="size-4" />} />
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={<Briefcase className="size-6" />} title="No hiring requests yet" description={res.data.raise ? "Raise one for each open position: management approves it and the band's deadlines start. You don't need a job opening first — HR completes it after approval." : "Hiring requests you can see appear here."} />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[960px] text-body">
            <thead className="border-b text-left text-meta text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Position</th>
                <th className="px-3 py-2 font-medium">Band</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Owner</th>
                <th className="px-3 py-2 font-medium">Next deadline</th>
                <th className="px-3 py-2 font-medium">Delays</th>
                <th className="px-3 py-2 font-medium">Time waiting on management</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b last:border-0 hover:bg-muted/40">
                  <td className="px-3 py-2">
                    <Link className="font-medium hover:underline" href={`/hr-ops/recruitment/${r.id}`}>{r.title}</Link>
                    <div className="text-meta text-muted-foreground">{r.company} · {r.positions} position{r.positions === 1 ? "" : "s"} · {r.candidates} candidate{r.candidates === 1 ? "" : "s"} · raised {fmtIst(r.raisedAt)}</div>
                  </td>
                  <td className="px-3 py-2">{r.bandLabel}{r.urgency === "URGENT" ? " · urgent" : ""}{r.complexity === "COMPLEX" ? " · complex" : ""}</td>
                  <td className="px-3 py-2"><StatusPill label={r.statusLabel} hue={STATUS_HUE[r.status] ?? "slate"} size="xs" /></td>
                  <td className="px-3 py-2">{r.ownerName}</td>
                  <td className="px-3 py-2"><DaysLeft r={r} /></td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {r.delays.map((d) => <StatusPill key={d} label={`Late: ${d}`} hue="red" size="xs" />)}
                      {r.inactive && <StatusPill label="Inactive" hue="amber" size="xs" />}
                      {!r.delays.length && !r.inactive && <span className="text-muted-foreground">—</span>}
                    </div>
                  </td>
                  <td className="px-3 py-2">{r.mgmtLostLabel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
