import Link from "next/link";
import { ArrowRight, CheckCircle2, ChevronRight, Clock } from "lucide-react";
import { Face, IconTile, SectionCard } from "@/components/ui/list-card";
import { LOOK_LINE, LOOK_LINK, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { StatusPill } from "@/components/shared/status-pill";
import { prisma } from "@/lib/prisma";
import type { AttentionItem, DashboardModel } from "@/lib/hr-ops/dashboards";
import { deadlineStates, isActiveReq, type DeadlineKind } from "@/lib/hr-ops/recruitment";
import type { Ref } from "@/lib/hr-ops/scorecard";
import { refLink, type CrmAccess } from "@/lib/hr-ops/scorecard-links";
import { fullName } from "@/lib/hr-ops/server/people";

// ============================================================
// "Where it's stuck": the five worst things behind the numbers, one sentence
// each, with who and how late, each opening its record. Built only from the
// records the dashboard already counted for this viewer (overdue tasks,
// missing daily reports, running hiring requests, and the attention items
// for management), so it never shows more than the numbers do. The look-ups
// below only add the dates and names for those same ids.
// ============================================================

interface StuckRow {
  key: string;
  text: string;
  who: string | null;
  late: string;
  lateMinutes: number;
  tag: string;
  href: string | null;
}

const DAY = 1440;
const DEADLINE_WORDS: Record<DeadlineKind, string> = { SHORTLIST_DUE: "first shortlist", OFFER_DUE: "offer acceptance", JOIN_DUE: "joining" };
const lateText = (min: number) => (min < DAY ? `${Math.max(1, Math.round(min / 60))} h late` : `${Math.floor(min / DAY)} day${Math.floor(min / DAY) === 1 ? "" : "s"} late`);
const dayText = (dayKey: string) => new Date(`${dayKey}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const refsOf = (model: DashboardModel, key: string, group?: string): Ref[] => {
  const m = [...model.headline, ...model.detail].find((x) => x.key === key);
  if (!m || !m.drillable) return [];
  return group ? (m.groups.find((g) => g.key === group)?.refs ?? []) : m.refs;
};

async function overdueTasks(model: DashboardModel, asOf: Date, crm: CrmAccess): Promise<StuckRow[]> {
  const ids = refsOf(model, "tasks_overdue").filter((r) => r.type === "HrTask").map((r) => r.id).slice(0, 200);
  if (!ids.length) return [];
  const rows = await prisma.hrTask.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, currentDueAt: true, assignee: { select: { firstName: true, lastName: true } } } });
  return rows.map((t) => {
    const min = Math.max(0, Math.floor((asOf.getTime() - t.currentDueAt.getTime()) / 60_000));
    return { key: `HrTask:${t.id}`, text: t.title, who: fullName(t.assignee), late: lateText(min), lateMinutes: min, tag: "Task overdue", href: refLink({ type: "HrTask", id: t.id }, crm) };
  });
}

/** Missing daily reports, one row per person (their oldest missing day sets how late). */
function missingReports(model: DashboardModel, asOf: Date, crm: CrmAccess): StuckRow[] {
  const byPerson = new Map<string, { name: string; days: string[] }>();
  for (const r of refsOf(model, "eod_on_time", "missing")) {
    if (r.type !== "EodDue") continue;
    const [emp, day] = r.id.split("|");
    if (!emp || !/^\d{4}-\d{2}-\d{2}$/.test(day ?? "")) continue;
    const e = byPerson.get(emp) ?? { name: (r.label ?? "").split(" · ")[0] || "Someone", days: [] };
    e.days.push(day);
    byPerson.set(emp, e);
  }
  return [...byPerson.entries()].map(([emp, e]) => {
    const oldest = [...e.days].sort()[0];
    const min = Math.max(0, Math.floor((asOf.getTime() - Date.parse(`${oldest}T13:30:00Z`)) / 60_000)); // 19:00 IST deadline
    const n = e.days.length;
    return {
      key: `EodPerson:${emp}`,
      text: n === 1 ? `Daily report for ${dayText(oldest)} not sent` : `${n} daily reports not sent, since ${dayText(oldest)}`,
      who: e.name,
      late: lateText(min),
      lateMinutes: min,
      tag: "Daily report",
      href: refLink({ type: "EodDue", id: `${emp}|${oldest}` }, crm),
    };
  });
}

/** Running hiring requests past a deadline (from the requests the dashboard counted). */
async function lateHiring(model: DashboardModel, asOf: Date, crm: CrmAccess): Promise<StuckRow[]> {
  const ids = refsOf(model, "crm_compliance").filter((r) => r.type === "RecRequisition").map((r) => r.id).slice(0, 200);
  if (!ids.length) return [];
  const reqs = await prisma.recRequisition.findMany({
    where: { id: { in: ids } },
    select: { id: true, status: true, ownerUserId: true, shortlistDueAt: true, offerDueAt: true, joinDueAt: true, firstShortlistAt: true, offersAcceptedAt: true, joinedAt: true, heldAt: true, closedAt: true, jobOpening: { select: { postingTitle: true } } },
  });
  const late = reqs
    .filter((r) => isActiveReq(r.status))
    .flatMap((r) => {
      const worst = deadlineStates(r, asOf).filter((x) => x.breached && !x.metAt).sort((a, b) => b.lateMinutes - a.lateMinutes);
      return worst.length ? [{ r, d: worst[0] }] : [];
    });
  if (!late.length) return [];
  const users = await prisma.user.findMany({ where: { id: { in: Array.from(new Set(late.map((x) => x.r.ownerUserId))) } }, select: { id: true, name: true } });
  const who = new Map(users.map((u) => [u.id, u.name]));
  return late.map(({ r, d }) => ({
    key: `RecRequisition:${r.id}`,
    text: `${r.jobOpening.postingTitle}: ${DEADLINE_WORDS[d.kind]} deadline missed`,
    who: who.get(r.ownerUserId) ?? null,
    late: lateText(d.lateMinutes),
    lateMinutes: d.lateMinutes,
    tag: "Hiring request",
    href: refLink({ type: "RecRequisition", id: r.id }, crm),
  }));
}

function fromAttention(items: AttentionItem[], crm: CrmAccess): StuckRow[] {
  return items.map((i) => ({
    key: i.refs[0] ? `${i.refs[0].type}:${i.refs[0].id}` : i.id,
    text: i.title,
    who: i.responsible.label,
    late: `waiting ${i.ageLabel}`,
    lateMinutes: i.ageMinutes,
    tag: i.impact === "HIGH" ? "Serious" : "Needs attention",
    href: i.refs[0] ? refLink(i.refs[0], crm) : null,
  }));
}

export async function WhereStuck({ model, canSeeAttention, crm }: { model: DashboardModel; canSeeAttention: boolean; crm: CrmAccess }) {
  const asOf = model.filter.asOf;
  const [tasks, hiring] = await Promise.all([overdueTasks(model, asOf, crm), lateHiring(model, asOf, crm)]);
  const all = [...(canSeeAttention ? fromAttention(model.attentionFirst, crm) : []), ...tasks, ...missingReports(model, asOf, crm), ...hiring];
  const seen = new Set<string>();
  const rows = all
    .filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true)))
    .sort((a, b) => b.lateMinutes - a.lateMinutes || a.text.localeCompare(b.text))
    .slice(0, 5);
  return (
    <SectionCard
      title="Where it's stuck"
      description="The longest waiting first."
      action={canSeeAttention ? <Link href="/hr-ops/attention" className={`min-h-10 ${LOOK_LINK}`}>Management attention <ArrowRight className="size-4" aria-hidden /></Link> : undefined}
      flush
    >
        {rows.length === 0 ? (
          <p className="flex items-center gap-2 border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 text-[13px] sm:px-[22px]"><CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-hidden /> Nothing is stuck right now. No overdue tasks, missing daily reports or late hiring requests.</p>
        ) : (
          <ul className="border-t border-[color:var(--look-rule,var(--border))]">
            {rows.map((r) => {
              const body = (
                <>
                  {r.who ? <Face name={r.who} /> : <IconTile tone="gold"><Clock /></IconTile>}
                  <div className="min-w-0 flex-1">
                    <p className={LOOK_ROW_NAME}>
                      {r.text} <span className="font-normal text-red-700 dark:text-red-400">— {r.late}</span>
                    </p>
                    {r.who && <p className={LOOK_ROW_SUB}>{r.who}</p>}
                  </div>
                  <StatusPill label={r.tag} hue={r.tag === "Serious" ? "red" : "amber"} size="xs" />
                  {r.href && <ChevronRight className="size-4 shrink-0 text-[#a09499]" aria-hidden />}
                </>
              );
              return (
                <li key={r.key}>
                  {r.href ? (
                    <Link href={r.href} className={LOOK_LINE}>{body}</Link>
                  ) : (
                    <div className={`${LOOK_LINE} hover:bg-transparent`}>{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
    </SectionCard>
  );
}
