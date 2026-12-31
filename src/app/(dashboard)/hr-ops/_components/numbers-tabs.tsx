import Link from "next/link";
import { holdsAnywhere, scorecardAccess } from "@/lib/hr-ops/access";
import { ATTENTION_ROLES, RECRUIT_READ, canSeeHrDashboard } from "@/lib/hr-ops/dashboards";
import { reportsFor } from "@/lib/hr-ops/reports";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { scorecardSubjects } from "@/lib/hr-ops/server/scorecard-data";

// ============================================================
// The "Team numbers" tabs: Overview · Needs your attention · Hiring numbers ·
// Reports · Monthly score. A tab shows only when its page would open for this
// viewer: the same switch and the same check the page (or its action) makes.
// Hiding is not the check; the pages still check for themselves.
// ============================================================

export type NumbersTab = "overview" | "attention" | "hiring" | "reports" | "score";

const TABS: { key: NumbersTab; label: string; href: string }[] = [
  { key: "overview", label: "Overview", href: "/hr-ops" },
  { key: "attention", label: "Needs your attention", href: "/hr-ops/attention" },
  { key: "hiring", label: "Hiring numbers", href: "/hr-ops/recruitment/dashboard" },
  { key: "reports", label: "Reports", href: "/hr-ops/reports" },
  { key: "score", label: "Monthly score", href: "/hr-ops/scorecard" },
];

/** Which tabs this viewer can open. */
export async function openNumbersTabs(): Promise<Set<NumbersTab>> {
  const ctx = await getHrOpsContext();
  const open = new Set<NumbersTab>();
  if (!ctx) return open;
  const v = ctx.viewer;
  const [dashOn, reportsOn, scoreOn] = await Promise.all([isHrOpsFlagOn("dashboards"), isHrOpsFlagOn("reports"), isHrOpsFlagOn("scorecard")]);
  // getHrDashboard / getAttentionPanel / getRecruitmentDashboard.
  if (dashOn && canSeeHrDashboard(v)) open.add("overview");
  if (dashOn && holdsAnywhere(v, ATTENTION_ROLES)) open.add("attention");
  if (dashOn && holdsAnywhere(v, RECRUIT_READ)) open.add("hiring");
  // listReports: the reports this viewer may open.
  if (reportsOn && reportsFor(v).length > 0) open.add("reports");
  // getScorecardIndex: at least one scorecard this viewer may see.
  if (scoreOn) {
    const subjects = await scorecardSubjects();
    if (subjects.some((s) => scorecardAccess(v, { subjectEmployeeId: s.employeeId, subjectUserId: s.userId, legalEntityId: s.legalEntityId, companies: s.companies }).canView)) open.add("score");
  }
  return open;
}

/** The tab strip; nothing when the viewer can open fewer than two of the pages. */
export async function NumbersTabs({ current }: { current: NumbersTab }) {
  const open = await openNumbersTabs();
  open.add(current);
  const tabs = TABS.filter((t) => open.has(t.key));
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="Team numbers" className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <ul className="flex w-max items-center gap-1 rounded-xl border border-border/70 bg-muted/40 p-0.5">
        {tabs.map((t) => {
          const on = t.key === current;
          return (
            <li key={t.key}>
              <Link
                href={t.href}
                aria-current={on ? "page" : undefined}
                className={`inline-flex whitespace-nowrap rounded-[10px] px-3 py-1.5 text-detail font-medium transition-colors ${on ? "bg-primary/[0.12] text-primary dark:bg-primary/20" : "text-muted-foreground hover:bg-background/70 hover:text-foreground"}`}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
