// ============================================================
// The lead page as a sales desk: the small rules behind it, kept pure so they
// can be tested without a page.
//
// The page itself (leads/[leadId]) shows one lead in tabs. Overview is the
// working screen: what is due, log the call, set the next follow-up, move to
// the next lead. Everything else that was on the long page sits in the other
// tabs, drawn by the same parts as before.
// ============================================================

export const DESK_TABS = ["overview", "booking", "activity", "calls", "insights", "files", "details"] as const;
export type DeskTab = (typeof DESK_TABS)[number];

export const DESK_TAB_LABEL: Record<DeskTab, string> = {
  overview: "Overview",
  booking: "Booking",
  activity: "Activity",
  calls: "Calls",
  insights: "Insights",
  files: "Visits & files",
  details: "Lead details",
};

export function isDeskTab(value: unknown): value is DeskTab {
  return typeof value === "string" && (DESK_TABS as readonly string[]).includes(value);
}

/** The tab named in the address, or Overview. */
export function deskTabFrom(value: unknown): DeskTab {
  const one = Array.isArray(value) ? value[0] : value;
  return isDeskTab(one) ? one : "overview";
}

export interface DeskQueuePlace {
  /** How many follow-ups are due. */
  total: number;
  /** This lead's place among them, from 1. Null when it is not one of them. */
  position: number | null;
  prevId: string | null;
  /** The lead to open next. From a lead outside the list, the first due one. */
  nextId: string | null;
}

/** Where this lead sits in the person's due follow-ups (earliest first). */
export function deskQueuePlace(ids: readonly string[], currentId: string): DeskQueuePlace {
  const at = ids.indexOf(currentId);
  if (at < 0) return { total: ids.length, position: null, prevId: null, nextId: ids[0] ?? null };
  return {
    total: ids.length,
    position: at + 1,
    prevId: at > 0 ? ids[at - 1]! : null,
    nextId: ids[at + 1] ?? null,
  };
}

/** "Next: add the slot" reads as a heading: "Add the slot". */
export function deskHeadline(label: string): string {
  const text = label.replace(/^next\s*:\s*/i, "").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
}

export interface DeskMoney {
  /** What the bar is measured against: the invoices, else the quotation. */
  total: number;
  paid: number;
  /** The booking advance that holds the slot. */
  advanceTarget: number;
  /** Still to collect before the slot can be held. 0 once the advance is in. */
  advanceDue: number;
  balanceDue: number;
  /** 0 to 1, for the bar. */
  paidPart: number;
  advancePart: number;
  stage: "advance" | "balance" | "paid";
}

/**
 * The payment card's figures. `advancePct` is the booking advance (30) and
 * the ₹1 tolerance is the same one the slot-blocking rule allows for GST
 * rounding, so the card never says "advance due" on a lead whose slot can
 * already be blocked.
 */
export function deskMoney(total: number, paid: number, advancePct: number): DeskMoney | null {
  if (!Number.isFinite(total) || total <= 0) return null;
  const got = Math.max(0, Number.isFinite(paid) ? paid : 0);
  const advanceTarget = Math.round(total * (advancePct / 100));
  const advanceMet = got >= total * (advancePct / 100) - 1;
  const balanceDue = Math.max(0, Math.round(total - got));
  const paidUp = got >= total - 1;
  return {
    total,
    paid: got,
    advanceTarget,
    advanceDue: advanceMet ? 0 : Math.max(0, advanceTarget - Math.round(got)),
    balanceDue: paidUp ? 0 : balanceDue,
    paidPart: Math.min(1, got / total),
    advancePart: advancePct / 100,
    stage: paidUp ? "paid" : advanceMet ? "balance" : "advance",
  };
}

/** Is the follow-up late? `due` is the moment it counts as late (effectiveDue). */
export function deskOverdue(due: Date | null, now: Date = new Date()): boolean {
  return !!due && due.getTime() < now.getTime();
}

/** Two letters for the round badge beside the name. */
export function deskInitials(name: string): string {
  // Words that start with a letter: "(demo)" and "&" are not part of a name.
  const words = name.trim().split(/\s+/).filter((w) => /^\p{L}/u.test(w));
  if (words.length === 0) return "?";
  const first = words[0]!.charAt(0);
  const last = words.length > 1 ? words[words.length - 1]!.charAt(0) : (words[0]!.charAt(1) ?? "");
  return (first + last).toUpperCase();
}

/**
 * The event type as the team wrote it. Leads hold free text ("Birthday Party",
 * "Wedding + Reception", "Sangeet / Mehendi / Haldi"), so the words are left
 * alone; only the first letter is raised ("other" -> "Other"). A value with no
 * small letters at all is a code, not writing ("CORPORATE_EVENT"), and is
 * turned into words.
 */
export function deskEventType(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const words = /\p{Ll}/u.test(text) ? text : text.toLowerCase().replace(/_+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
