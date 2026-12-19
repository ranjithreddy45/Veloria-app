// ============================================================
// Why a lead was closed: the fixed list a person picks from when they mark a
// lead Lost. "Junk" reasons say it was never a real enquiry.
// ------------------------------------------------------------
// Lead.lostReason stores the LABEL, because the sales reports group by that
// text as it is. The optional note goes in the lead's history, not in the
// reason, so the reports keep one row per reason.
//
// The labels are also read by win-back (winback-config.ts), which has shorter
// waits for a few codes such as PRICE. None of these labels matches one, so
// closing a lead with a reason never makes a customer message go out sooner
// than before (a test holds that).
//
// Only people are asked. Automations, imports and "Who was this call?" close
// leads in their own way and are not stopped by this list. Pure.
// ============================================================

export interface LostReason {
  value: string;
  label: string;
  /** The ad quality this also records. Set only on junk reasons. */
  junk?: "JUNK_ACCIDENTAL" | "JUNK_WRONG_SERVICE" | "JUNK_OUT_OF_AREA" | "JUNK_UNREACHABLE" | "DUPLICATE";
}

export const LOST_REASONS: readonly LostReason[] = [
  { value: "PRICE_HIGH", label: "Price too high" },
  { value: "BOOKED_ELSEWHERE", label: "Booked elsewhere" },
  { value: "DATE_TAKEN", label: "Date not available" },
  { value: "HALL_UNSUITABLE", label: "Hall did not suit" },
  { value: "EVENT_OFF", label: "Event cancelled or postponed" },
  { value: "STOPPED_REPLYING", label: "Stopped replying" },
  { value: "OTHER", label: "Other reason" },
  { value: "JUNK_WRONG_SERVICE", label: "Wanted something else", junk: "JUNK_WRONG_SERVICE" },
  { value: "JUNK_OUT_OF_AREA", label: "Outside our area", junk: "JUNK_OUT_OF_AREA" },
  { value: "JUNK_ACCIDENTAL", label: "Enquired by mistake", junk: "JUNK_ACCIDENTAL" },
  { value: "JUNK_UNREACHABLE", label: "Wrong or dead number", junk: "JUNK_UNREACHABLE" },
  { value: "DUPLICATE", label: "Duplicate enquiry", junk: "DUPLICATE" },
];

export const LOST_REASON_NEEDED = "Pick why this lead is being closed.";
export const LOST_NOTE_MAX = 500;

export function lostReasonOf(value: unknown): LostReason | null {
  return LOST_REASONS.find((r) => r.value === value) ?? null;
}

const JUNK_LABELS: ReadonlySet<string> = new Set(LOST_REASONS.filter((r) => r.junk).map((r) => r.label));

/** The lead was closed as junk with this list: nobody to win back. */
export function isJunkLostReason(lostReason: string | null | undefined): boolean {
  return !!lostReason && JUNK_LABELS.has(lostReason);
}

/** The ad quality says this was never a real enquiry. */
export function isJunkQuality(quality: string | null | undefined): boolean {
  return quality === "DUPLICATE" || !!quality?.startsWith("JUNK_");
}

/** What goes in the lead's history: the reason, then anything typed beside it. */
export function lostHistoryNote(reason: LostReason, note?: string | null): string {
  const typed = note?.trim().slice(0, LOST_NOTE_MAX);
  return typed ? `${reason.label}: ${typed}` : reason.label;
}

/**
 * The lead fields to write with a person's reason. A junk reason also fills in
 * the ad quality, the same way the Ad quality picker does, but only when nobody
 * has reviewed it yet: a person's earlier answer stays. The first-qualified
 * time is never touched: Google reads a new time as a new conversion.
 */
export function lostLeadData(reason: LostReason, currentQuality: string | null | undefined) {
  if (!reason.junk || (currentQuality && currentQuality !== "UNREVIEWED")) return { lostReason: reason.label };
  return {
    lostReason: reason.label,
    leadQuality: reason.junk,
    qualityReason: reason.label,
    qlUploadStatus: "SKIPPED" as const,
  };
}

/**
 * The lead fields to write when a person takes a lead out of Lost. The reason
 * goes, and so does a junk mark that came with it: otherwise the lead could not
 * be marked Won. A quality somebody set by hand stays.
 */
export function reopenedLeadData(lead: { lostReason?: string | null; leadQuality?: string | null; qualityReason?: string | null }) {
  const reason = LOST_REASONS.find((r) => r.junk && r.label === lead.lostReason);
  const cameWithIt = !!reason && lead.leadQuality === reason.junk && lead.qualityReason === reason.label;
  return {
    ...(lead.lostReason ? { lostReason: null } : {}),
    ...(cameWithIt ? { leadQuality: "UNREVIEWED" as const, qualityReason: null, qlUploadStatus: "PENDING" as const } : {}),
  };
}
