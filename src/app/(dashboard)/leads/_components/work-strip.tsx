import Link from "next/link";
import { Flame, Phone, FileText, Trophy } from "lucide-react";
import { cn } from "@/lib/utils";
import { getSalesWorkStrip } from "@/actions/sales-worklist.actions";

// ============================================================
// The rep's strip: where they stand, and what to do next.
//
// The scoreboard lives on eleven pages under /performance. A rep working their
// list had to leave it to see their standing, so nobody looked and the
// competition did nothing. A scoreboard you navigate to is a report; a
// scoreboard beside the work is an incentive.
//
// "Follow-ups overdue" and "Never contacted" used to be here too, counted by a
// rule of their own that did not match the list. They are now quick filters
// above the list, where the number always equals the rows it opens.
// ============================================================

function Stat({
  icon,
  value,
  label,
  href,
}: {
  icon: React.ReactNode;
  value: string | number;
  label: string;
  href?: string;
}) {
  const body = (
    <>
      <span className="text-primary [&>svg]:size-3.5" aria-hidden>
        {icon}
      </span>
      <span className="font-semibold tabular-nums text-foreground">{value}</span>
      <span className="text-muted-foreground">{label}</span>
    </>
  );
  const shell = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-primary/8 px-2.5 py-1 text-detail";
  // Only a figure that leads somewhere looks clickable.
  return href ? (
    <Link href={href} className={cn(shell, "hover:bg-primary/15")}>
      {body}
    </Link>
  ) : (
    <span className={shell}>{body}</span>
  );
}

export async function WorkStrip() {
  const res = await getSalesWorkStrip();
  if (!res.success) return null;
  const d = res.data;
  // A row of zeros for someone who does not sell is noise.
  if (d.todayPoints === 0 && d.callsToday === 0 && d.quotesToday === 0 && d.rank === null) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Your day">
      <Stat icon={<Flame />} value={d.todayPoints} label="points today" />
      <Stat
        icon={<Trophy />}
        // "Unranked" is the truth for someone with no points yet, not last place.
        value={d.rank === null ? "Unranked" : `#${d.rank}`}
        label={d.rank === null ? "this month" : `of ${d.teamSize} this month`}
        href="/performance/leaderboard"
      />
      <Stat icon={<Phone />} value={d.callsToday} label="calls logged today" />
      <Stat icon={<FileText />} value={d.quotesToday} label="quotes sent today" />
    </div>
  );
}
