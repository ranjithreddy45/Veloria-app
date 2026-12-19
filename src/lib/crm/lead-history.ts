import type { Prisma, PrismaClient } from "@prisma/client";

// ============================================================
// Lead history: every change of a lead's status or owner, with from, to, who
// and when. It cannot be rebuilt later, so every path that writes Lead.status
// or Lead.assignedToId goes through here; lead-history.guard.test.ts fails when
// a file writes either without it.
//
// Which function:
//   - the change is inside a transaction  → recordLeadChange(s) with that tx,
//     so the change and its history commit together or not at all.
//   - no transaction, or a new lead coming in → tryRecordLeadChange(s) straight
//     after the write. It never throws. (Never use it with a tx: Postgres aborts
//     the whole transaction on the first error, caught or not.)
//
// Append-only: nothing may update or delete LeadHistory rows.
// ============================================================

/** Any Prisma client: the base one or a transaction. */
type Db = PrismaClient | Prisma.TransactionClient;

/** The path a change came through. */
export type LeadHistoryVia =
  | "lead_create" // typed in by a person
  | "lead_page" // lead page and the leads list: edit, claim, status, quality
  | "whatsapp_inbox" // owner or status changed beside a WhatsApp chat
  | "quotation" // a quote was sent, approved or blocked a slot: Proposal Sent
  | "convert_to_deal"
  | "bulk"
  | "pipeline" // deal created or dragged on the board
  | "deal_booking" // deal turned into a booking, so the lead is Won
  | "caller_type" // "Who was this call?"
  | "caller_type_undo"
  | "import" // spreadsheet import
  | "meta_sheet_import"
  | "macro"
  | "automation" // workflow step
  | "assignment_rule" // rules engine picked the owner of a new lead
  | "capture" // website, ads, WhatsApp, phone and Push API intake
  | "web_form"
  | "landing_form" // step 2 of the landing form named an area
  | "whatsapp_reply" // a known customer wrote in: re-routed / re-opened
  | "meta_test_lead"
  | "stranded_leads" // moved off someone who has left
  | "assistant" // Veloria AI
  | "status_guard"; // setLeadStatusGuarded, for a caller that names no path

/**
 * The paths a caller of updateLead / updateLeadStatus may name. Both are server
 * actions, so the value can come from a browser and the rows can never be
 * corrected: anything else counts as the lead page.
 */
const CALLER_VIAS = ["lead_page", "whatsapp_inbox", "quotation"] as const;
export type LeadCallerVia = (typeof CALLER_VIAS)[number];
export function callerVia(via: unknown): LeadCallerVia {
  return CALLER_VIAS.find((v) => v === via) ?? "lead_page";
}

/** The fields we track. Leave one out when the write did not touch it. */
export interface LeadTracked {
  status?: string | null;
  assignedToId?: string | null;
}

export interface LeadChange {
  leadId: string;
  before: LeadTracked;
  after: LeadTracked;
}

export interface LeadChangeMeta {
  via: LeadHistoryVia;
  /** Who did it. Null, empty or "system" = the system. */
  actorId?: string | null;
  /** Their name, when already in hand; otherwise it is looked up. */
  actorName?: string | null;
  /** Why the status changed (the Lost reason). Kept on the status row only. */
  note?: string | null;
}

/**
 * The Lead.assignedAt to write together with a new owner: now when the lead
 * goes to someone else, null when it is left with nobody, and nothing at all
 * when the owner stays the same (re-saving a form must not restart the clock).
 */
export function assignedAtPatch(
  previousOwnerId: string | null | undefined,
  nextOwnerId: string | null | undefined,
  now: Date = new Date(),
): { assignedAt?: Date | null } {
  const prev = previousOwnerId || null;
  const next = nextOwnerId || null;
  if (prev === next) return {};
  return { assignedAt: next ? now : null };
}

type PendingRow = Pick<Prisma.LeadHistoryCreateManyInput, "leadId" | "field" | "fromValue" | "toValue">;

/** The rows these changes are worth: one per field that really changed. */
export function leadHistoryRows(changes: LeadChange[]): PendingRow[] {
  const rows: PendingRow[] = [];
  for (const { leadId, before, after } of changes) {
    const fields = [
      ["STATUS", before.status, after.status],
      ["OWNER", before.assignedToId, after.assignedToId],
    ] as const;
    for (const [field, from, to] of fields) {
      if (to === undefined) continue; // not written
      const fromValue = from || null;
      const toValue = to || null;
      if (fromValue !== toValue) rows.push({ leadId, field, fromValue, toValue });
    }
  }
  return rows;
}

/** Record many changes made by one person in one go. A no-change records nothing. */
export async function recordLeadChanges(db: Db, changes: LeadChange[], meta: LeadChangeMeta): Promise<void> {
  const rows = leadHistoryRows(changes);
  if (rows.length === 0) return;

  const actorId = meta.actorId && meta.actorId !== "system" ? meta.actorId : null;
  let actorName = actorId ? meta.actorName || null : null;

  // Names are frozen now: people get renamed and leave.
  const ids = new Set<string>();
  for (const r of rows) {
    if (r.field !== "OWNER") continue;
    if (r.fromValue) ids.add(r.fromValue);
    if (r.toValue) ids.add(r.toValue);
  }
  if (actorId && !actorName) ids.add(actorId);
  const names = new Map<string, string>();
  if (ids.size > 0) {
    const users = await db.user.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, name: true, email: true },
    });
    for (const u of users) names.set(u.id, u.name || u.email);
  }
  if (actorId && !actorName) actorName = names.get(actorId) ?? null;
  const label = (r: PendingRow, id: string | null | undefined) =>
    r.field === "OWNER" && id ? (names.get(id) ?? null) : null;

  await db.leadHistory.createMany({
    data: rows.map((r) => ({
      ...r,
      fromLabel: label(r, r.fromValue),
      toLabel: label(r, r.toValue),
      actorId,
      actorName,
      via: meta.via,
      ...(meta.note && r.field === "STATUS" ? { note: meta.note } : {}),
    })),
  });
}

/** Record one lead's change. */
export async function recordLeadChange(db: Db, change: LeadChange & LeadChangeMeta): Promise<void> {
  const { leadId, before, after, ...meta } = change;
  await recordLeadChanges(db, [{ leadId, before, after }], meta);
}

/**
 * The same, but a failure is logged and swallowed: the lead is already saved,
 * and neither intake nor a finished action may be reported as failed because of
 * its history. The rows go in the log line, so they can still be put back.
 */
export async function tryRecordLeadChanges(db: Db, changes: LeadChange[], meta: LeadChangeMeta): Promise<void> {
  try {
    await recordLeadChanges(db, changes, meta);
  } catch (e) {
    console.error(
      "[LEAD_HISTORY_FAILED]",
      JSON.stringify({
        at: new Date().toISOString(),
        via: meta.via,
        actorId: meta.actorId ?? null,
        note: meta.note ?? null,
        rows: leadHistoryRows(changes),
      }),
      e,
    );
  }
}

export async function tryRecordLeadChange(db: Db, change: LeadChange & LeadChangeMeta): Promise<void> {
  const { leadId, before, after, ...meta } = change;
  await tryRecordLeadChanges(db, [{ leadId, before, after }], meta);
}
