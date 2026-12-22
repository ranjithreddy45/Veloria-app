// ============================================================
// Fix list page data: builds the viewer (who reports to them, whether they
// hold Management) and loads what that viewer may see. Read-only.
// Who sees what is decided in access.ts; this file only fetches.
// Spec: docs/fix-list/SPEC.md
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { ageInDays, parseFixListMode } from "./escalation";
import { fixCheckLabel, fixCheckOrder } from "./labels";
import { FIX_LIST_ADMIN_ROLES, hasTeam, remindedDays, reminderStage, seesEveryone, type FixViewer } from "./access";
import type { FixListMode } from "./types";

/** HR-ops roles that see every person's fix list (with SUPER_ADMIN / ADMIN). */
const MANAGEMENT_HR_ROLES = ["CEO", "MANAGEMENT"] as const;
/** Most dismissals listed. */
const DISMISSED_LIMIT = 200;

export interface FixRow {
  id: string;
  checkKey: string;
  ownerUserId: string;
  label: string;
  href: string;
  since: Date;
  /** "Problem since": whole IST days since `since`. Display only. */
  ageDays: number;
  /** Escalation: whole IST days since firstNotifiedAt. null = not reminded yet. */
  remindedDays: number | null;
}

export interface FixGroup {
  checkKey: string;
  title: string;
  howToFix: string;
  /** Oldest first. */
  items: FixRow[];
}

export interface TeamPerson {
  userId: string;
  name: string;
  /** Oldest problem (since), days. */
  oldestDays: number;
  /** Longest-reminded item, days; null when nothing has been reminded yet. */
  maxRemindedDays: number | null;
  /** Items reminded for 3+ days (the manager is told). */
  escalated: number;
  /** Oldest first. */
  items: FixRow[];
}

export interface EveryoneRow {
  userId: string;
  name: string;
  open: number;
  /** Oldest problem (since), days. */
  oldestDays: number;
  /** Longest-reminded open item, days; null when nothing has been reminded yet. */
  maxRemindedDays: number | null;
  /** In check order, only checks with at least one item. */
  perCheck: { checkKey: string; title: string; count: number }[];
}

export interface DismissedRow {
  id: string;
  title: string;
  label: string;
  href: string;
  ownerName: string;
  byName: string;
  dismissedAt: Date;
  reason: string;
  /** The check no longer finds it. */
  nowFixed: boolean;
}

export interface FixListPageData {
  /** FIX_LIST_MODE when the page was built. */
  mode: FixListMode;
  seesEveryone: boolean;
  hasTeam: boolean;
  mine: FixGroup[];
  mineCount: number;
  mineOldestDays: number;
  /** null when the viewer manages nobody. */
  team: TeamPerson[] | null;
  /** null unless admin / management. */
  everyone: EveryoneRow[] | null;
  /** "all" for admin / management, "team" for a manager, null otherwise. */
  dismissedScope: "all" | "team" | null;
  dismissed: DismissedRow[];
}

/** An item link is app-relative; anything else falls back to the page itself. */
export function safeHref(href: string): string {
  return href.startsWith("/") && !href.startsWith("//") ? href : "/fix-list";
}

const displayName = (u: { name: string | null; email: string } | undefined) => u?.name?.trim() || u?.email.split("@")[0] || "Unknown";

/** FIX_LIST_MODE, read at request time (same parse as the engine's fixListMode()). */
export function fixListModeNow(): FixListMode {
  return parseFixListMode(process.env.FIX_LIST_MODE);
}

/**
 * Does this user hold Management for the fix list? The same rule as HR-ops
 * `roleHolders` (src/lib/hr-ops/server/people.ts): a CEO / MANAGEMENT grant
 * that is not revoked and covers the whole company (no legal entity, department
 * or location scope), held by an active login with a live Employee record
 * (not deleted, not EXITED). A scoped grant does not see everyone.
 */
export async function loadIsManagement(userId: string): Promise<boolean> {
  const [grants, employees] = await Promise.all([
    prisma.hrOpsRoleGrant.count({
      where: {
        userId,
        revokedAt: null,
        role: { in: [...MANAGEMENT_HR_ROLES] },
        legalEntityId: null,
        departmentId: null,
        location: null,
        user: { isActive: true },
      },
    }),
    prisma.employee.count({ where: { userId, deletedAt: null, status: { not: "EXITED" } } }),
  ]);
  return grants > 0 && employees > 0;
}

/**
 * Hide "Fix list" from this person's sidebar? Only while FIX_LIST_MODE is not
 * "on", and never for admins / management (they preview it). Read by the
 * dashboard layout on the server, so switching FIX_LIST_MODE=on (and reloading
 * the app) shows the entry to everyone with no code change. If the
 * Management lookup fails while the mode is not on, the entry stays hidden.
 */
export async function fixListHiddenInMenu(user: { id?: string | null; role?: string | null }, mode: FixListMode = fixListModeNow()): Promise<boolean> {
  if (mode === "on") return false;
  if ((FIX_LIST_ADMIN_ROLES as readonly string[]).includes(user.role ?? "")) return false;
  if (!user.id) return true;
  try {
    return !(await loadIsManagement(user.id));
  } catch (e) {
    console.error("[FIX_LIST_MENU]", e);
    return true;
  }
}

/** Who the viewer is for the fix list: Management grant + direct reports. */
export async function loadFixViewer(user: { id: string; role?: string | null }): Promise<FixViewer> {
  const [isManagement, reports] = await Promise.all([
    loadIsManagement(user.id),
    prisma.employee.findMany({
      where: { reportingManager: { userId: user.id, deletedAt: null }, deletedAt: null, status: { not: "EXITED" }, userId: { not: null } },
      select: { userId: true },
    }),
  ]);
  const reportUserIds = new Set(reports.map((r) => r.userId!).filter((id) => id !== user.id));
  return { userId: user.id, role: user.role, isManagement, reportUserIds };
}

const OPEN = { resolvedAt: null, dismissedAt: null } as const;
const ROW_SELECT = { id: true, checkKey: true, ownerUserId: true, label: true, href: true, since: true, firstNotifiedAt: true } as const;

/** Longest-reminded first (not-yet-reminded last), then the oldest problem. */
export function compareFixRows(a: FixRow, b: FixRow): number {
  return (b.remindedDays ?? -1) - (a.remindedDays ?? -1) || a.since.getTime() - b.since.getTime() || a.id.localeCompare(b.id);
}

const maxReminded = (rows: readonly FixRow[]): number | null =>
  rows.reduce<number | null>((m, r) => (r.remindedDays == null ? m : Math.max(m ?? 0, r.remindedDays)), null);

export async function loadFixListPage(
  user: { id: string; role?: string | null },
  now: Date = new Date(),
  opts: { viewer?: FixViewer; mode?: FixListMode } = {},
): Promise<FixListPageData> {
  const viewer = opts.viewer ?? (await loadFixViewer(user));
  const all = seesEveryone(viewer);
  const team = hasTeam(viewer);
  const teamIds = [...viewer.reportUserIds];

  const toRow = ({ firstNotifiedAt, ...r }: { id: string; checkKey: string; ownerUserId: string; label: string; href: string; since: Date; firstNotifiedAt: Date | null }): FixRow => ({
    ...r,
    href: safeHref(r.href),
    ageDays: ageInDays(r.since, now),
    remindedDays: remindedDays(firstNotifiedAt, now),
  });

  const [mineRaw, teamRaw, everyoneRaw, dismissedRaw] = await Promise.all([
    prisma.fixListItem.findMany({ where: { ownerUserId: viewer.userId, ...OPEN }, select: ROW_SELECT, orderBy: { since: "asc" } }),
    team ? prisma.fixListItem.findMany({ where: { ownerUserId: { in: teamIds }, ...OPEN }, select: ROW_SELECT, orderBy: { since: "asc" } }) : Promise.resolve([]),
    all
      ? prisma.fixListItem.groupBy({ by: ["ownerUserId", "checkKey"], where: OPEN, _count: { _all: true }, _min: { since: true, firstNotifiedAt: true } })
      : Promise.resolve([]),
    all || team
      ? prisma.fixListItem.findMany({
          where: { dismissedAt: { not: null }, ...(all ? {} : { ownerUserId: { in: teamIds } }) },
          select: { id: true, checkKey: true, ownerUserId: true, label: true, href: true, dismissedAt: true, dismissedById: true, dismissReason: true, resolvedAt: true },
          orderBy: { dismissedAt: "desc" },
          take: DISMISSED_LIMIT,
        })
      : Promise.resolve([]),
  ]);

  // Names for every person the page mentions.
  const userIds = new Set<string>([...teamRaw.map((r) => r.ownerUserId), ...everyoneRaw.map((r) => r.ownerUserId)]);
  for (const d of dismissedRaw) {
    userIds.add(d.ownerUserId);
    if (d.dismissedById) userIds.add(d.dismissedById);
  }
  const users = userIds.size
    ? await prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true, email: true } })
    : [];
  const userById = new Map(users.map((u) => [u.id, u]));
  const nameOf = (id: string | null) => (id ? displayName(userById.get(id)) : "Unknown");

  // Mine, grouped by check (check order), longest-reminded first inside.
  const mineRows = mineRaw.map(toRow).sort(compareFixRows);
  const groups = new Map<string, FixRow[]>();
  for (const r of mineRows) groups.set(r.checkKey, [...(groups.get(r.checkKey) ?? []), r]);
  const mine: FixGroup[] = [...groups.entries()]
    .sort(([a], [b]) => fixCheckOrder(a) - fixCheckOrder(b) || a.localeCompare(b))
    .map(([checkKey, items]) => ({ checkKey, ...fixCheckLabel(checkKey), items }));

  // Team, grouped by person, the person with the oldest item first.
  let teamPeople: TeamPerson[] | null = null;
  if (team) {
    const byPerson = new Map<string, FixRow[]>();
    for (const r of teamRaw.map(toRow).sort(compareFixRows)) byPerson.set(r.ownerUserId, [...(byPerson.get(r.ownerUserId) ?? []), r]);
    teamPeople = [...byPerson.entries()]
      .map(([userId, items]) => ({
        userId,
        name: nameOf(userId),
        items,
        oldestDays: Math.max(...items.map((i) => i.ageDays)),
        maxRemindedDays: maxReminded(items),
        escalated: items.filter((i) => reminderStage(i.remindedDays) !== "OWNER").length,
      }))
      .sort(
        (a, b) =>
          (b.maxRemindedDays ?? -1) - (a.maxRemindedDays ?? -1) ||
          b.oldestDays - a.oldestDays ||
          b.items.length - a.items.length ||
          a.name.localeCompare(b.name),
      );
  }

  // Everyone: per person open count, oldest age, per-check counts.
  let everyone: EveryoneRow[] | null = null;
  if (all) {
    const byPerson = new Map<string, { open: number; oldest: Date | null; firstNotified: Date | null; perCheck: Map<string, number> }>();
    for (const g of everyoneRaw) {
      const p = byPerson.get(g.ownerUserId) ?? { open: 0, oldest: null, firstNotified: null, perCheck: new Map<string, number>() };
      const n = g._count._all;
      p.open += n;
      p.perCheck.set(g.checkKey, (p.perCheck.get(g.checkKey) ?? 0) + n);
      const min = g._min.since;
      if (min && (!p.oldest || min < p.oldest)) p.oldest = min;
      const first = g._min.firstNotifiedAt;
      if (first && (!p.firstNotified || first < p.firstNotified)) p.firstNotified = first;
      byPerson.set(g.ownerUserId, p);
    }
    everyone = [...byPerson.entries()]
      .map(([userId, p]) => ({
        userId,
        name: nameOf(userId),
        open: p.open,
        oldestDays: p.oldest ? ageInDays(p.oldest, now) : 0,
        maxRemindedDays: remindedDays(p.firstNotified, now),
        perCheck: [...p.perCheck.entries()]
          .sort(([a], [b]) => fixCheckOrder(a) - fixCheckOrder(b))
          .map(([checkKey, count]) => ({ checkKey, title: fixCheckLabel(checkKey).title, count })),
      }))
      .sort(
        (a, b) =>
          (b.maxRemindedDays ?? -1) - (a.maxRemindedDays ?? -1) || b.oldestDays - a.oldestDays || b.open - a.open || a.name.localeCompare(b.name),
      );
  }

  const dismissed: DismissedRow[] = dismissedRaw.map((d) => ({
    id: d.id,
    title: fixCheckLabel(d.checkKey).title,
    label: d.label,
    href: safeHref(d.href),
    ownerName: nameOf(d.ownerUserId),
    byName: nameOf(d.dismissedById),
    dismissedAt: d.dismissedAt!,
    reason: d.dismissReason ?? "",
    nowFixed: d.resolvedAt != null,
  }));

  return {
    mode: opts.mode ?? fixListModeNow(),
    seesEveryone: all,
    hasTeam: team,
    mine,
    mineCount: mineRows.length,
    mineOldestDays: mineRows.reduce((m, r) => Math.max(m, r.ageDays), 0),
    team: teamPeople,
    everyone,
    dismissedScope: all ? "all" : team ? "team" : null,
    dismissed,
  };
}
