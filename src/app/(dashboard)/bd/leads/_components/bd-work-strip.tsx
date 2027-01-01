import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { getBdWorkStrip } from "@/actions/acq-lead.actions";

// ============================================================
// The BD rep's strip: where they stand, and what to do next — the BD twin of
// the Sales leads WorkStrip. Every urgent counter is a LINK to exactly the
// leads it counted, so nobody hunts for the next call — they land on it.
// Executives see their own book; BD Head / admins see the whole team.
// Server component: no client JS, and it cannot drift from the list because
// its links re-run the very same server-side filters.
// ============================================================

function Stat({
  label,
  value,
  href,
  tone = "plain",
  actionText,
}: {
  label: string;
  value: number;
  href: string;
  tone?: "plain" | "urgent" | "good";
  actionText: string;
}) {
  // A cell of the joined strip (owner's design, 1 Jan 2027). Every cell is a
  // link to exactly the leads it counted; the line under the number says what
  // opening it is for, in red when the count is overdue work.
  return (
    <StatTile
      label={label}
      value={value}
      href={href}
      trend={{ text: actionText, tone: "neutral", intent: tone === "urgent" ? "bad" : "neutral" }}
      className={tone === "urgent" ? "[&_[data-part=value]]:text-destructive" : undefined}
    />
  );
}

export async function BdWorkStrip() {
  const res = await getBdWorkStrip();
  if (!res.success) return null;
  const d = res.data;

  // Fully clear and nothing logged — a row of zeros would be noise.
  if (
    d.overdue === 0 &&
    d.dueToday === 0 &&
    d.slaBreached === 0 &&
    d.callsToday === 0 &&
    d.visitsUpcoming === 0
  ) {
    return null;
  }

  const who = d.scope === "team" ? "Team" : "My";

  return (
    <MetricStrip>
      <Stat
        label={`${who} follow-ups overdue`}
        value={d.overdue}
        tone={d.overdue > 0 ? "urgent" : "plain"}
        href="/bd/leads?view=followup&due=overdue"
        actionText="View now"
      />
      <Stat
        label="Due today"
        value={d.dueToday}
        tone={d.dueToday > 0 ? "good" : "plain"}
        href="/bd/leads?view=followup"
        actionText="View leads"
      />
      <Stat
        label="First call overdue"
        value={d.slaBreached}
        tone={d.slaBreached > 0 ? "urgent" : "plain"}
        href="/bd/leads?stage=NEW"
        actionText="Take action"
      />
      <Stat 
        label="Calls logged today" 
        value={d.callsToday} 
        href="/bd/leads"
        actionText="Log a call"
      />
      <Stat
        label="Visits next 7 days"
        value={d.visitsUpcoming}
        href="/bd/leads?view=followup"
        actionText="View schedule"
      />
    </MetricStrip>
  );
}
