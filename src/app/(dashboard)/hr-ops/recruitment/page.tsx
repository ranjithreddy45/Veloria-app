import type { Metadata } from "next";
import Link from "next/link";
import { Briefcase, Inbox, Settings2, UserCheck, Users } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { getRequisitions, type RequisitionRow } from "@/actions/hr-ops-recruitment.actions";
import { fmtIst } from "@/lib/hr-ops/labels";
import { MoreLinks } from "../_components/more-links";
import { RaiseRequisitionButton } from "./_components/raise-dialog";
import { LOOK_BUTTON, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { ListBody, ListCard, ListFooter } from "@/components/ui/list-card";

export const metadata: Metadata = { title: "Hiring requests" };

const STATUS_HUE: Record<string, Hue> = { RAISED: "amber", APPROVED: "sky", JD_FINALISED: "sky", PUBLISHED: "blue", SOURCING: "purple", ON_HOLD: "slate", FILLED: "emerald", CANCELLED: "neutral" };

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
    <div className="flex flex-wrap items-center gap-2">
      <Link href="/hr-ops/recruitment/approvals" className={LOOK_BUTTON}><Inbox className="size-4" aria-hidden /> Hiring decisions</Link>
      <Link href="/hr-ops/recruitment/my-part" className={LOOK_BUTTON}><UserCheck className="size-4" aria-hidden /> My part in hiring</Link>
      {res.success && res.data.raise && <RaiseRequisitionButton options={res.data.raise} />}
      {/* The links needed now and then sit behind the three dots. */}
      <MoreLinks
        items={[
          v?.isHiringTeam && { href: "/hr-ops/recruitment/bench", label: "Bench", icon: <Users /> },
          v?.isHiringTeam && { href: "/hr-ops/recruitment/settings", label: "Deadlines per band", icon: <Settings2 /> },
          v?.canOpenAts && { href: "/recruitment", label: "Recruitment (ATS)", icon: <Briefcase /> },
        ]}
      />
    </div>
  );
  if (!res.success) {
    return (
      <div className="space-y-6">
        <PageHeader title={title} description="Hiring requests, their deadlines, management's time to decide, and fair-hiring checks." />
        <EmptyState
          tone="warning"
          title="Couldn't open hiring requests"
          description={res.error}
          action={res.error.includes("My part") ? <Link href="/hr-ops/recruitment/my-part" className={LOOK_BUTTON}>Open My part in hiring</Link> : undefined}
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
        description={v?.isHiringTeam ? "Open a hiring request and follow each position's band deadlines, owner, delays and the time management's decisions took." : "Positions for your department: raise a hiring request, see whether management approved it, and follow its deadlines."}
        actions={actions}
      />
      <MetricStrip>
        <StatTile label="Running" value={running.length} sub="Approved and being filled" />
        <StatTile label="Past a deadline" value={late} sub={late ? "Shortlist, offer or joining is late" : "All within their deadlines"} />
        <StatTile label="No recent activity" value={quiet} sub={quiet ? "Nothing has moved lately" : "Every request is moving"} />
        <StatTile label="Waiting for approval" value={waiting} sub={waiting ? "Management has to decide" : "Nothing waits on management"} />
      </MetricStrip>
      {rows.length === 0 ? (
        <EmptyState icon={<Briefcase className="size-6" />} title="No hiring requests yet" description={res.data.raise ? "Raise one for each open position: management approves it and the band's deadlines start. You don't need a job opening first: HR completes it after approval." : "Hiring requests you can see appear here."} action={res.data.raise ? <RaiseRequisitionButton options={res.data.raise} /> : undefined} />
      ) : (
        <ListCard>
          <ListBody>
            <Table className="min-w-[980px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Position</TableHead>
                  <TableHead>Band</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead>Next deadline</TableHead>
                  <TableHead>Delays</TableHead>
                  <TableHead>Time waiting on management</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead><span className="sr-only">Open</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-normal">
                      <Link className={`${LOOK_ROW_NAME} outline-none hover:text-primary focus-visible:underline`} href={`/hr-ops/recruitment/${r.id}`}>{r.title}</Link>
                      <span className={LOOK_ROW_SUB}>{r.company} · {r.positions} position{r.positions === 1 ? "" : "s"} · {r.candidates} candidate{r.candidates === 1 ? "" : "s"} · raised {fmtIst(r.raisedAt)}</span>
                    </TableCell>
                    <TableCell>{r.bandLabel}{r.urgency === "URGENT" ? " · urgent" : ""}{r.complexity === "COMPLEX" ? " · complex" : ""}</TableCell>
                    <TableCell>{r.ownerName}</TableCell>
                    <TableCell><DaysLeft r={r} /></TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-wrap gap-1">
                        {r.delays.map((d) => <StatusPill key={d} label={`Late: ${d}`} hue="red" size="xs" />)}
                        {r.inactive && <StatusPill label="Inactive" hue="amber" size="xs" />}
                        {!r.delays.length && !r.inactive && <span className="text-muted-foreground">—</span>}
                      </div>
                    </TableCell>
                    <TableCell>{r.mgmtLostLabel}</TableCell>
                    <TableCell><StatusPill label={r.statusLabel} hue={STATUS_HUE[r.status] ?? "slate"} size="xs" /></TableCell>
                    <TableRowChevron href={`/hr-ops/recruitment/${r.id}`} label={`Open ${r.title}`} />
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ListBody>
          <ListFooter>{rows.length.toLocaleString("en-IN")} hiring request{rows.length === 1 ? "" : "s"}</ListFooter>
        </ListCard>
      )}
    </div>
  );
}
