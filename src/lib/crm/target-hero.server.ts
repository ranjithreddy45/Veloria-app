import "server-only";
import { advancesBetween, closedLeads } from "@/lib/crm/advances.server";
import { istDayOfMonth, istMonthOf, istMonthWindow } from "@/lib/crm/ist-month";
import { managesLeads } from "@/lib/crm/lead-filters";
import { hallsForLeads } from "@/lib/crm/lead-hall.server";
import { maskPhoneName } from "@/lib/crm/lead-name-mask";
import { NO_MONTH, sumMonth } from "@/lib/crm/lead-team";
import { loadOpenQuotes } from "@/lib/crm/sales-game.server";
import { monthAgainstTarget, targetsInForce } from "@/lib/crm/sales-targets.server";
import { rankShares, shareOf, sideGoal, type HeroPerson, type HeroScope, type HeroSide, type PlanQuote, type TargetHeroData } from "@/lib/crm/target-hero";
import { getVenueMonthProgress } from "@/lib/crm-venue/targets";
import { marginOfQuotes, marginRowsOf } from "@/lib/finance/sales-margin.server";
import { prisma } from "@/lib/prisma";

interface Viewer {
  id: string;
  role: string;
}

/**
 * The target card for everyone who may open leads. Each figure is the one the
 * rest of the app prints: closes by their first-ever payment (closedLeads),
 * sales against target (monthAgainstTarget), margin as the Costs page has it,
 * venues as Settings → Venue CRMs & targets shows them. A salesperson gets
 * their own amounts and, of the others, only the share of target.
 */
export async function loadTargetHero(viewer: Viewer, may: { edit: boolean; editVenues: boolean }, now: Date = new Date()): Promise<TargetHeroData> {
  const { year, month } = istMonthOf(now);
  const { start, end } = istMonthWindow(year, month);
  const { day, days } = istDayOfMonth(now);
  const manager = managesLeads(viewer.role);
  const [advances, active] = await Promise.all([advancesBetween(start, end), prisma.venue.findMany({ where: { isActive: true }, select: { id: true } })]);
  const closes = closedLeads(advances, start, end);
  const [months, targets, margins, progress] = await Promise.all([
    monthAgainstTarget(null, now, advances),
    targetsInForce(null, now),
    marginRowsOf(closes),
    getVenueMonthProgress(active.map((v) => v.id), year, month, closes),
  ]);
  const marginTarget = new Map(targets.flatMap((t) => (t.marginTarget !== null && Number(t.marginTarget) > 0 ? [[t.userId, Number(t.marginTarget)] as const] : [])));

  const sideOf = (sales: HeroSide["sales"], mine: (ownerId: string | null) => boolean, target: number | null): HeroSide => {
    const side: HeroSide = { sales, margin: { achieved: 0, target }, closed: 0, costed: 0 };
    closes.forEach((c, i) => {
      if (!mine(c.ownerId)) return;
      side.closed += 1;
      const earned = margins[i]!.margin;
      if (earned === null) return;
      side.costed += 1;
      side.margin.achieved += earned;
    });
    return side;
  };
  const whole = sumMonth(months.values());
  const company = sideOf({ achieved: whole.value, target: whole.targetValue }, () => true, marginTarget.size > 0 ? [...marginTarget.values()].reduce((a, b) => a + b, 0) : null);

  const ids = [...new Set([...[...months].filter(([, m]) => m.targetValue > 0).map(([id]) => id), ...marginTarget.keys()])];
  const users = ids.length > 0 ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true, image: true }, orderBy: { name: "asc" } }) : [];
  const people: HeroPerson[] = users.map((u) => {
    const m = months.get(u.id) ?? NO_MONTH;
    return { id: u.id, name: u.name ?? u.email ?? "Unnamed", image: u.image, ...sideOf({ achieved: m.value, target: m.targetValue }, (o) => o === u.id, marginTarget.get(u.id) ?? null) };
  });

  const kind = marginTarget.size > 0 ? "margin" : "sales";
  const rows = people.flatMap((p) => {
    const goal = sideGoal(p);
    if (goal.kind !== kind || goal.target <= 0) return [];
    return [{ id: p.id, name: p.name, image: p.image, share: shareOf([goal]), sub: manager || p.id === viewer.id ? { achieved: goal.achieved, target: goal.target } : null }];
  });

  return {
    month: new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "Asia/Kolkata" }).format(now),
    daysLeft: days - day + 1,
    manager,
    viewerId: viewer.id,
    mayEdit: may.edit,
    mayEditVenues: may.editVenues,
    company,
    people: manager ? people : people.filter((p) => p.id === viewer.id),
    venues: progress.map((v) => ({
      id: v.venueId,
      name: v.venueName,
      crm: v.crm?.name ?? null,
      deals: { achieved: v.actual.events, target: v.target?.events ?? 0 },
      revenue: { achieved: v.actual.bookedValue, target: v.target?.bookedValue ?? 0 },
    })),
    ranks: { kind, rows: rankShares(rows) },
  };
}

const MOST = 40;

/** Open quotations whose advance is not in yet, largest first, for the plan. */
export async function loadPlanQuotes(scope: HeroScope, id: string | null, now: Date = new Date()): Promise<{ quotes: PlanQuote[]; total: number }> {
  let open = await loadOpenQuotes(scope === "person" && id ? id : null, now);
  if (scope === "venue") {
    const halls = await hallsForLeads(open.map((q) => q.leadId));
    open = open.filter((q) => halls.get(q.leadId)?.id === id);
  }
  const shown = open.sort((a, b) => b.value - a.value).slice(0, MOST);
  const [margins, owners] = await Promise.all([
    marginOfQuotes(shown.map((q) => q.quoteId)),
    prisma.user.findMany({ where: { id: { in: shown.flatMap((q) => q.ownerId ?? []) } }, select: { id: true, name: true } }),
  ]);
  const nameOf = new Map(owners.map((u) => [u.id, u.name]));
  return {
    total: open.length,
    quotes: shown.map((q) => ({ leadId: q.leadId, name: maskPhoneName(q.name), owner: (q.ownerId && nameOf.get(q.ownerId)) || null, value: q.value, margin: margins.get(q.quoteId) ?? null })),
  };
}
