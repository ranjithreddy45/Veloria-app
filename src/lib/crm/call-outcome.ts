// ============================================================
// Call outcomes — what happened when a rep phoned a customer, and which of
// those outcomes count as having actually reached them.
//
// THE RULE (applies to every manual "log a call" path):
//
//   Reached the customer  (Connected, Needs follow-up / Completed, Callback
//   requested) → it is the lead's first response: it stops the speed-to-lead
//   SLA clock (Lead.firstRespondedAt), resolves open SLA escalations and earns
//   the "Lead contacted" / "Contacted within SLA" Velos points.
//
//   Did not reach them    (No answer, Busy / Voicemail, Wrong number) → the
//   attempt is still saved and still counts as a touch on the lead (touchCount,
//   lastTouchedAt, so "Never contacted" clears and the attempt shows on the
//   timeline, and calls-made counts include it). It does NOT stop the SLA clock
//   and does NOT earn contact points: ringing a phone nobody answered is not a
//   response to the customer.
//
// There is no default outcome. The rep has to pick one, because a default of
// "Connected" quietly turned every unanswered call into a first response.
//
// Plain module (not "use server") so both the client composer and the server
// actions can import it.
// ============================================================

export const CALL_OUTCOMES = [
  { value: "CONNECTED", label: "Connected", reached: true },
  { value: "NO_ANSWER", label: "No answer", reached: false },
  { value: "BUSY", label: "Busy", reached: false },
  { value: "FOLLOW_UP", label: "Needs follow-up", reached: true },
] as const;

export type CallOutcome = (typeof CALL_OUTCOMES)[number]["value"];

/** Shown next to the disabled "Log call" button until an outcome is picked. */
export const CALL_OUTCOME_HINT = "Pick what happened on the call";

export function isCallOutcome(value: unknown): value is CallOutcome {
  return typeof value === "string" && CALL_OUTCOMES.some((o) => o.value === value);
}

/** Display label for a stored outcome (falls back to the raw value for old rows). */
export function callOutcomeLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return CALL_OUTCOMES.find((o) => o.value === value)?.label ?? value;
}

/** True only when the customer was actually spoken to (see THE RULE above). */
export function callOutcomeReachedCustomer(value: string | null | undefined): boolean {
  return CALL_OUTCOMES.some((o) => o.value === value && o.reached);
}

/**
 * Same rule for the /crm/calls call log (CallLog.disposition). COMPLETED and
 * CALLBACK_REQUESTED mean someone picked up; NO_ANSWER, BUSY, VOICEMAIL and
 * WRONG_NUMBER mean the customer was not reached.
 */
const REACHED_DISPOSITIONS = new Set(["COMPLETED", "CALLBACK_REQUESTED"]);

export function callDispositionReachedCustomer(disposition: string | null | undefined): boolean {
  return !!disposition && REACHED_DISPOSITIONS.has(disposition);
}
