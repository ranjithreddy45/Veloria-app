// ============================================================
// What an upcoming event still lacks, in words. Pure.
// ------------------------------------------------------------
// The readiness checks (computeOperationReadiness) ask "is anything waiting?",
// so an event with no vendors at all passes "Vendors confirmed". That is right
// for going live, but someone asking "what is not ready?" needs to hear about
// what was never filled in too. This says both.
// ============================================================

export interface EventFacts {
  /** A hold or tentative date has no event plan yet, and needs none. */
  confirmed: boolean;
  guestCount: number;
  hasOperation: boolean;
  /** DRAFT | PUBLISHED | LOCKED; null = none made. */
  functionSheet: string | null;
  openMandatoryTasks: number;
  unassignedMandatoryTasks: number;
  staff: number;
  staffUnconfirmed: number;
  vendors: number;
  vendorsUnconfirmed: number;
  /** PLANNED | IN_PROGRESS | COMPLETED; null = none made. */
  kitchenPlan: string | null;
  hasMenu: boolean;
  openRequisitions: number;
  openDispatches: number;
  signedOff: boolean;
}

const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Everything not ready or not filled in, most basic first. Empty for a date that is only held. */
export function eventGaps(e: EventFacts): string[] {
  if (!e.confirmed) return [];
  const gaps: string[] = [];
  if (e.guestCount <= 0) gaps.push("Guest count is missing");
  if (!e.hasOperation) gaps.push("No event plan has been created");
  if (!e.hasMenu) gaps.push("No menu saved");
  if (!e.functionSheet) gaps.push("No function sheet");
  else if (e.functionSheet === "DRAFT") gaps.push("Function sheet is still a draft");
  if (e.staff === 0) gaps.push("No staff assigned");
  else if (e.staffUnconfirmed > 0) gaps.push(`${some(e.staffUnconfirmed, "staff member")} not confirmed`);
  if (e.vendors === 0) gaps.push("No vendors added");
  else if (e.vendorsUnconfirmed > 0) gaps.push(`${some(e.vendorsUnconfirmed, "vendor")} not confirmed`);
  if (!e.kitchenPlan) gaps.push("No kitchen plan");
  else if (e.kitchenPlan !== "COMPLETED") gaps.push("Kitchen plan is not finished");
  if (e.openMandatoryTasks > 0) {
    const nobody = e.unassignedMandatoryTasks > 0 ? `, ${e.unassignedMandatoryTasks} with nobody assigned` : "";
    gaps.push(`${some(e.openMandatoryTasks, "must-do task")} open${nobody}`);
  }
  if (e.openRequisitions > 0) gaps.push(`${some(e.openRequisitions, "purchase request")} not received`);
  if (e.openDispatches > 0) gaps.push(`${some(e.openDispatches, "dispatch", "dispatches")} not delivered`);
  if (e.hasOperation && !e.signedOff) gaps.push("Not signed off");
  return gaps;
}

/** Where the sales-to-operations handover stands. */
export function handoverWords(h: { status: string; scheduledAt: string | null; late: boolean } | null): string {
  if (!h) return "No handover meeting recorded";
  if (h.status === "COMPLETED") return "Done";
  if (h.status === "CANCELLED") return "Cancelled";
  if (h.status === "SCHEDULED") return h.scheduledAt ? `Planned for ${h.scheduledAt}` : "Planned, no time set";
  return h.late ? "Not scheduled yet, past its 24-hour limit" : "Not scheduled yet";
}
