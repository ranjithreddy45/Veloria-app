// ============================================================
// Win-back engine — owned-demand recovery sweeps. Three best-effort,
// never-throwing scans (mirrors lead-pipeline.ts), each batched at TAKE 200,
// each idempotently tracked by one WinbackTarget row per subject:
//
//   (a) runAbandonedQuoteWinback()  — QuoteShareLink viewed but unpaid N days
//   (b) runLostLeadRevivalWinback() — Lead status=LOST, per-reason cool-off
//   (c) runEventProximityWinback()  — open enquiry whose eventDate is near-term
//
// Each recovers a subject by enrolling it into the configured win-back Cadence
// (via the unauthed enrollEntityIntoCadence helper) or, when no cadence is
// configured, firing a direct approved-template WhatsApp. No money mutation —
// strictly read + enroll/notify.
//
// Plain library (NOT "use server"): import-only by the cron sub-routes.
// ============================================================

import { Prisma, type WinbackKind } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isJunkLostReason } from "@/lib/crm/lost-reasons";
import { notifyAwait } from "@/lib/notify";
import { logActivity } from "@/lib/activity-logger";
import { sendWhatsApp } from "@/lib/integrations/whatsapp";
import { enrollEntityIntoCadence } from "@/lib/winback/enroll-into-cadence";
import {
  resolveWinbackCadence,
  coolOffDaysForLostReason,
  WINBACK_FALLBACK_TEMPLATE,
  N_DAYS_ABANDONED,
  PROXIMITY_WINDOW_MIN_DAYS,
  PROXIMITY_WINDOW_MAX_DAYS,
  WINBACK_MAX_PENDING_AGE_DAYS,
} from "@/lib/winback/winback-config";

const BATCH = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface WinbackRunResult {
  kind: WinbackKind;
  scanned: number;
  enrolled: number;
  fired: number;
  skipped: number;
  errors: number;
}

function emptyResult(kind: WinbackKind): WinbackRunResult {
  return { kind, scanned: 0, enrolled: 0, fired: 0, skipped: 0, errors: 0 };
}

// ------------------------------------------------------------
// Idempotency — find-or-create the WinbackTarget for a subject. The approved
// delta gives only @@index (not @@unique) on (kind, *Id), so we do an explicit
// findFirst-then-create. A rare concurrent dup row is benign because the enroll
// itself is guarded by CadenceEnrollment @@unique(cadenceId, entityId).
// ------------------------------------------------------------
interface SubjectKey {
  kind: WinbackKind;
  leadId?: string | null;
  contactId?: string | null;
  shareLinkId?: string | null;
}

async function findOrCreateTarget(
  key: SubjectKey,
  extra: {
    lostReason?: string | null;
    eventDate?: Date | null;
    coolOffUntil?: Date | null;
  }
): Promise<{ id: string; status: string; isNew: boolean; createdAt: Date } | null> {
  try {
    const where: Prisma.WinbackTargetWhereInput = { kind: key.kind };
    if (key.shareLinkId) where.shareLinkId = key.shareLinkId;
    else if (key.leadId) where.leadId = key.leadId;
    else if (key.contactId) where.contactId = key.contactId;
    else return null;

    const existing = await prisma.winbackTarget.findFirst({
      where,
      select: { id: true, status: true, createdAt: true },
    });
    if (existing) {
      return { id: existing.id, status: existing.status, isNew: false, createdAt: existing.createdAt };
    }

    await prisma.winbackTarget.create({
      data: {
        kind: key.kind,
        status: "PENDING",
        leadId: key.leadId ?? null,
        contactId: key.contactId ?? null,
        shareLinkId: key.shareLinkId ?? null,
        lostReason: extra.lostReason ?? null,
        eventDate: extra.eventDate ?? null,
        coolOffUntil: extra.coolOffUntil ?? null,
      },
    });
    // Two overlapping runs can both get here and create a row each (there is
    // no unique key). Both then settle on the OLDEST row for the subject, and
    // the claim in dispatchRecovery lets only one of them send (R1-1).
    const oldest = await prisma.winbackTarget.findFirst({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, status: true, createdAt: true },
    });
    if (!oldest) return null;
    return { id: oldest.id, status: oldest.status, isNew: true, createdAt: oldest.createdAt };
  } catch (e) {
    console.error("[winback findOrCreateTarget] error:", e);
    return null;
  }
}

/**
 * Backlog guard: a PENDING target has been sendable for longer than
 * WINBACK_MAX_PENDING_AGE_DAYS — since it was created or, for a lost lead
 * (whose target is created when the cool-off starts), since the cool-off
 * ended. Such a target is skipped, not changed, so the guard is reversible.
 */
function pendingTooLong(target: { createdAt: Date }, sendableFrom: Date | null, now: Date): boolean {
  const since = Math.max(target.createdAt.getTime(), sendableFrom?.getTime() ?? 0);
  return now.getTime() - since > WINBACK_MAX_PENDING_AGE_DAYS * DAY_MS;
}

// ------------------------------------------------------------
// Recovery dispatch — enroll into the configured cadence, else direct-fire an
// approved WhatsApp template. Persists the outcome on the WinbackTarget and
// alerts the assigned rep. Awaits everything (no fire-and-forget) so the
// serverless freeze after the response can't drop the writes.
// ------------------------------------------------------------
interface DispatchArgs {
  kind: WinbackKind;
  targetId: string;
  leadId?: string | null;
  contactId?: string | null;
  assignedToId?: string | null;
  phone?: string | null;
  templateParams: Record<string, string>;
  alertTitle: string;
  alertMessage: string;
  actionUrl: string;
}

/** busy: another run holds this target's claim right now — nothing done here. */
type DispatchOutcome = "enrolled" | "fired" | "skipped" | "error" | "busy";

/** How long a claimed target is "in flight" before another run may try it. */
const CLAIM_WINDOW_MS = 15 * 60 * 1000;

async function dispatchRecovery(args: DispatchArgs): Promise<DispatchOutcome> {
  const now = new Date();
  // ---- Claim BEFORE any send (R1-1) ---------------------------------------
  // Compare-and-swap on (status PENDING, attempts as read): exactly one of two
  // overlapping runs bumps attempts and goes on; the other sees count 0 and
  // skips. Nothing below runs without the claim.
  const current = await prisma.winbackTarget.findUnique({
    where: { id: args.targetId },
    select: { status: true, attempts: true },
  });
  if (!current || current.status !== "PENDING") return "skipped";
  // ...and not while another run is mid-send: a target stays PENDING until its
  // send resolves, so a fresh claim inside the window is refused.
  const claimed = await prisma.winbackTarget.updateMany({
    where: {
      id: args.targetId,
      status: "PENDING",
      attempts: current.attempts,
      OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lt: new Date(now.getTime() - CLAIM_WINDOW_MS) } }],
    },
    data: { attempts: { increment: 1 }, lastAttemptAt: now },
  });
  if (claimed.count === 0) return "busy";
  try {
    const cadence = await resolveWinbackCadence(args.kind);

    if (cadence && args.leadId) {
      const { enrollmentId, alreadyEnrolled } = await enrollEntityIntoCadence(
        cadence.id,
        args.leadId,
        "LEAD",
        cadence.firstStepDelayMs
      );
      if (!enrollmentId) {
        // Nothing was sent: the target stays PENDING for the next run.
        return "error";
      }
      await prisma.winbackTarget.update({
        where: { id: args.targetId },
        data: {
          status: "ENROLLED",
          cadenceId: cadence.id,
          enrollmentId,
        },
      });
      if (!alreadyEnrolled) {
        await maybeAlertRep(args, now);
        logActivity({
          userId: "system",
          action: "WINBACK_ENROLL",
          entityType: "winback_target",
          entityId: args.targetId,
          changes: { kind: args.kind, cadenceId: cadence.id, leadId: args.leadId },
        });
      }
      return "enrolled";
    }

    // No cadence configured for this kind → direct WhatsApp fallback.
    const template = WINBACK_FALLBACK_TEMPLATE[args.kind];
    if (!template || !args.phone) {
      await prisma.winbackTarget.update({
        where: { id: args.targetId },
        data: { status: "SUPPRESSED" },
      });
      return "skipped";
    }

    const res = await sendWhatsApp({
      to: args.phone,
      template,
      params: args.templateParams,
    });

    if (res.success) {
      await prisma.winbackTarget.update({
        where: { id: args.targetId },
        data: {
          status: "CONTACTED",
          whatsappMessageId: res.messageId ?? null,
        },
      });
      await maybeAlertRep(args, now);
      logActivity({
        userId: "system",
        action: "WINBACK_DIRECT_FIRE",
        entityType: "winback_target",
        entityId: args.targetId,
        changes: { kind: args.kind, template, contactId: args.contactId },
      });
      return "fired";
    }

    // Send failed. If WhatsApp simply isn't configured nothing left the
    // building, so the target stays PENDING. Any other failure may already
    // have been delivered (timeout, provider error after acceptance), so it is
    // terminal: never resent automatically.
    if (/not configured/i.test(res.error ?? "")) return "error";
    await prisma.winbackTarget.update({
      where: { id: args.targetId },
      data: { status: "EXHAUSTED" },
    });
    return "error";
  } catch (e) {
    // The attempt is already counted by the claim; an exception mid-dispatch
    // leaves the target PENDING only if nothing could have been sent before it.
    console.error("[winback dispatchRecovery] error:", e);
    return "error";
  }
}

async function maybeAlertRep(args: DispatchArgs, _now: Date): Promise<void> {
  if (!args.assignedToId) return;
  await notifyAwait({
    userId: args.assignedToId,
    title: args.alertTitle,
    message: args.alertMessage,
    type: "SYSTEM",
    actionUrl: args.actionUrl,
  });
}

function contactName(c?: { firstName?: string | null; lastName?: string | null } | null): string {
  if (!c) return "there";
  return `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || "there";
}

function inrLabel(amount: Prisma.Decimal | number | string | null | undefined): string {
  const n = amount == null ? 0 : Number(amount);
  return `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

/**
 * The occasion as it reads inside a template sentence ("…for your {{2}}").
 * Stored values are free text in mixed case ("WEDDING", "Birthday Party",
 * "sangeet", "NONE"), and the old fallback "your event" produced
 * "for your your event". Lower-case, underscores to spaces, and fall back to
 * "celebration" so every value reads naturally after "your".
 */
export function occasionLabel(raw: string | null | undefined): string {
  const cleaned = (raw ?? "").replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned || /^(none|null|undefined|n\/?a|other|-)$/i.test(cleaned)) return "celebration";
  return cleaned.toLowerCase();
}

/** Event date for customer copy, pinned to IST so a UTC server never shows the day before. */
export function eventDateLabel(date: Date | null | undefined): string {
  return date
    ? date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })
    : "your event date";
}

// ============================================================
// (a) Abandoned-quote recovery
// ============================================================
// QuoteShareLink rows viewed (lastViewedAt set) at least N days ago but never
// paid (no settled invoice). silentNudgeFiredAt is the one-shot dedupe flag so
// a daily rerun never re-nudges the same link.
// ============================================================
export async function runAbandonedQuoteWinback(): Promise<WinbackRunResult> {
  const kind: WinbackKind = "ABANDONED_QUOTE";
  const result = emptyResult(kind);
  const now = new Date();
  const cutoff = new Date(now.getTime() - N_DAYS_ABANDONED * DAY_MS);
  // Backlog guard at the query: a link last viewed before this has been
  // sendable for over WINBACK_MAX_PENDING_AGE_DAYS. Its target is skipped
  // anyway (pendingTooLong), and it stays un-nudged, so without this bound the
  // oldest such links would fill every BATCH and starve the fresh ones.
  const staleBefore = new Date(cutoff.getTime() - WINBACK_MAX_PENDING_AGE_DAYS * DAY_MS);

  try {
    const links = await prisma.quoteShareLink.findMany({
      where: {
        status: "ACTIVE",
        silentNudgeFiredAt: null,
        lastViewedAt: { not: null, lt: cutoff, gte: staleBefore },
        contactId: { not: null },
      },
      select: {
        id: true,
        leadId: true,
        contactId: true,
        primaryQuotationId: true,
        clientName: true,
        clientPhone: true,
        occasion: true,
        grandTotal: true,
        payInvoiceId: true,
      },
      orderBy: { lastViewedAt: "asc" },
      take: BATCH,
    });
    result.scanned = links.length;

    for (const link of links) {
      try {
        // Paid detection: treat null / "__pending__" payInvoiceId as unpaid;
        // for a real invoice ref, only skip when it's actually settled.
        if (link.payInvoiceId && link.payInvoiceId !== "__pending__") {
          const invoice = await prisma.invoice.findUnique({
            where: { id: link.payInvoiceId },
            select: { status: true, balanceDue: true },
          });
          if (
            invoice &&
            (invoice.status === "PAID" ||
              invoice.status === "PARTIALLY_PAID" ||
              Number(invoice.balanceDue) <= 0)
          ) {
            // Customer already paid (at least an advance) — never nudge them.
            await markLinkNudged(link.id);
            result.skipped++;
            continue;
          }
        }

        // Accepted since: the quotation became a booking (CONVERTED) or the
        // lead was won — never nudge them either.
        const [quotation, lead] = await Promise.all([
          link.primaryQuotationId
            ? prisma.salesQuotation.findUnique({ where: { id: link.primaryQuotationId }, select: { status: true } })
            : null,
          link.leadId
            ? prisma.lead.findUnique({ where: { id: link.leadId }, select: { status: true, assignedToId: true } })
            : null,
        ]);
        if (quotation?.status === "CONVERTED" || lead?.status === "WON") {
          await markLinkNudged(link.id);
          result.skipped++;
          continue;
        }

        if (!link.contactId) {
          result.skipped++;
          continue;
        }

        const contact = await prisma.contact.findUnique({
          where: { id: link.contactId },
          select: { firstName: true, lastName: true, phone: true, deletedAt: true },
        });
        if (!contact || contact.deletedAt) {
          await markLinkNudged(link.id);
          result.skipped++;
          continue;
        }

        const target = await findOrCreateTarget(
          { kind, leadId: link.leadId, contactId: link.contactId, shareLinkId: link.id },
          {}
        );
        if (!target) {
          result.errors++;
          continue;
        }
        if (!target.isNew && target.status !== "PENDING") {
          await markLinkNudged(link.id);
          result.skipped++;
          continue;
        }
        if (pendingTooLong(target, null, now)) {
          result.skipped++;
          continue;
        }

        const assignedToId = lead?.assignedToId ?? null;

        const name = link.clientName || contactName(contact);
        const outcome = await dispatchRecovery({
          kind,
          targetId: target.id,
          leadId: link.leadId,
          contactId: link.contactId,
          assignedToId,
          phone: link.clientPhone || contact.phone,
          templateParams: {
            customerName: name,
            occasion: occasionLabel(link.occasion),
            grandTotal: inrLabel(link.grandTotal),
          },
          alertTitle: "💸 Abandoned quote — re-engage",
          alertMessage: `${name} viewed their quote (${inrLabel(link.grandTotal)}) but hasn't paid. Win-back started.`,
          actionUrl: link.leadId ? `/leads/${link.leadId}` : `/quotations`,
        });

        // One-shot: stamp silentNudgeFiredAt ONLY on a successful dispatch so
        // this link is never re-scanned. On 'error' (cadence enroll returned
        // null, WhatsApp send failed, or a thrown exception) leave the flag null
        // — attempts is already incremented on the WinbackTarget — so the next
        // daily sweep retries instead of silently dropping the customer.
        // Mirrors cooling-lead-catch.ts (stamp one-shot only on success).
        if (outcome !== "error" && outcome !== "busy") {
          await markLinkNudged(link.id);
        }
        tally(result, outcome);
      } catch (e) {
        console.error("[runAbandonedQuoteWinback] row error:", e);
        result.errors++;
      }
    }
  } catch (e) {
    console.error("[runAbandonedQuoteWinback] error:", e);
  }
  return result;
}

async function markLinkNudged(id: string): Promise<void> {
  try {
    await prisma.quoteShareLink.update({
      where: { id },
      data: { silentNudgeFiredAt: new Date() },
    });
  } catch (e) {
    console.error("[markLinkNudged] error:", e);
  }
}

// ============================================================
// (b) Lost-lead taxonomy revival
// ============================================================
// Lead status=LOST whose per-reason cool-off has elapsed (measured from
// updatedAt as a lostAt proxy; coolOffUntil is frozen on the WinbackTarget at
// first scan). One target per lead; coolingEnrolledAt is left to the cooling
// feature — here we dedupe purely on the WinbackTarget.
// ============================================================
export async function runLostLeadRevivalWinback(): Promise<WinbackRunResult> {
  const kind: WinbackKind = "LOST_LEAD_REVIVAL";
  const result = emptyResult(kind);
  const now = new Date();

  try {
    const leads = await prisma.lead.findMany({
      where: {
        status: "LOST",
        deletedAt: null,
      },
      select: {
        id: true,
        title: true,
        lostReason: true,
        updatedAt: true,
        assignedToId: true,
        eventType: true,
        contactId: true,
        contact: { select: { firstName: true, lastName: true, phone: true, deletedAt: true } },
      },
      orderBy: { updatedAt: "asc" },
      take: BATCH,
    });
    result.scanned = leads.length;

    for (const lead of leads) {
      try {
        if (!lead.contact || lead.contact.deletedAt) {
          result.skipped++;
          continue;
        }

        // Closed as junk by a person: there is no customer to win back.
        if (isJunkLostReason(lead.lostReason)) {
          result.skipped++;
          continue;
        }

        const coolOffDays = coolOffDaysForLostReason(lead.lostReason);
        const eligibleAt = new Date(lead.updatedAt.getTime() + coolOffDays * DAY_MS);

        // Existing target? Respect its frozen coolOffUntil; otherwise compute.
        const target = await findOrCreateTarget(
          { kind, leadId: lead.id, contactId: lead.contactId },
          { lostReason: lead.lostReason, coolOffUntil: eligibleAt }
        );
        if (!target) {
          result.errors++;
          continue;
        }
        if (!target.isNew && target.status !== "PENDING") {
          result.skipped++;
          continue;
        }

        // Re-read the (possibly frozen) coolOffUntil for the eligibility gate.
        const row = await prisma.winbackTarget.findUnique({
          where: { id: target.id },
          select: { coolOffUntil: true },
        });
        const gate = row?.coolOffUntil ?? eligibleAt;
        if (gate > now) {
          result.skipped++;
          continue;
        }
        // Sendable since the cool-off ended (the target was made at its start).
        if (pendingTooLong(target, gate, now)) {
          result.skipped++;
          continue;
        }

        const name = contactName(lead.contact);
        const outcome = await dispatchRecovery({
          kind,
          targetId: target.id,
          leadId: lead.id,
          contactId: lead.contactId,
          assignedToId: lead.assignedToId,
          phone: lead.contact.phone,
          templateParams: {
            customerName: name,
            occasion: occasionLabel(lead.eventType),
          },
          alertTitle: "🔁 Lost lead revival",
          alertMessage: `Reviving ${name} (lost: ${lead.lostReason || "unspecified"}). Win-back started.`,
          actionUrl: `/leads/${lead.id}`,
        });
        tally(result, outcome);
      } catch (e) {
        console.error("[runLostLeadRevivalWinback] row error:", e);
        result.errors++;
      }
    }
  } catch (e) {
    console.error("[runLostLeadRevivalWinback] error:", e);
  }
  return result;
}

// ============================================================
// (c) Event-date-proximity win-back
// ============================================================
// Old open enquiries (status NOT IN WON/LOST) whose eventDate now falls inside
// the near-term window [MIN..MAX] days out. Excludes leads already converted to
// a live booking (handled by status filter + booking check) so we never message
// someone who already paid.
// ============================================================
export async function runEventProximityWinback(): Promise<WinbackRunResult> {
  const kind: WinbackKind = "EVENT_DATE_PROXIMITY";
  const result = emptyResult(kind);
  const now = new Date();
  const windowStart = new Date(now.getTime() + PROXIMITY_WINDOW_MIN_DAYS * DAY_MS);
  const windowEnd = new Date(now.getTime() + PROXIMITY_WINDOW_MAX_DAYS * DAY_MS);

  try {
    const leads = await prisma.lead.findMany({
      where: {
        deletedAt: null,
        status: { notIn: ["WON", "LOST"] },
        eventDate: { gte: windowStart, lte: windowEnd },
      },
      select: {
        id: true,
        title: true,
        eventDate: true,
        eventType: true,
        assignedToId: true,
        contactId: true,
        contact: { select: { firstName: true, lastName: true, phone: true, deletedAt: true } },
        deal: { select: { booking: { select: { id: true, status: true } } } },
      },
      orderBy: { eventDate: "asc" },
      take: BATCH,
    });
    result.scanned = leads.length;

    for (const lead of leads) {
      try {
        if (!lead.contact || lead.contact.deletedAt) {
          result.skipped++;
          continue;
        }
        // Already has a live (non-cancelled) booking → they're effectively won.
        const booking = lead.deal?.booking;
        if (booking && booking.status !== "CANCELLED") {
          result.skipped++;
          continue;
        }

        const target = await findOrCreateTarget(
          { kind, leadId: lead.id, contactId: lead.contactId },
          { eventDate: lead.eventDate }
        );
        if (!target) {
          result.errors++;
          continue;
        }
        if (!target.isNew && target.status !== "PENDING") {
          result.skipped++;
          continue;
        }
        if (pendingTooLong(target, null, now)) {
          result.skipped++;
          continue;
        }

        const name = contactName(lead.contact);
        const dateLabel = eventDateLabel(lead.eventDate);
        const outcome = await dispatchRecovery({
          kind,
          targetId: target.id,
          leadId: lead.id,
          contactId: lead.contactId,
          assignedToId: lead.assignedToId,
          phone: lead.contact.phone,
          templateParams: {
            customerName: name,
            eventDate: dateLabel,
          },
          alertTitle: "📅 Event date approaching",
          alertMessage: `${name}'s event (${dateLabel}) is near and still unbooked. Win-back started.`,
          actionUrl: `/leads/${lead.id}`,
        });
        tally(result, outcome);
      } catch (e) {
        console.error("[runEventProximityWinback] row error:", e);
        result.errors++;
      }
    }
  } catch (e) {
    console.error("[runEventProximityWinback] error:", e);
  }
  return result;
}

function tally(result: WinbackRunResult, outcome: DispatchOutcome): void {
  switch (outcome) {
    case "enrolled":
      result.enrolled++;
      break;
    case "fired":
      result.fired++;
      break;
    case "skipped":
    case "busy":
      result.skipped++;
      break;
    case "error":
      result.errors++;
      break;
  }
}
