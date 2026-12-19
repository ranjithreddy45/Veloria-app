"use server";

// ============================================================
// "Who was this call?": mark a call lead as Customer / Vendor / Staff / Other,
// and undo it. Rules in src/lib/crm/caller-type.ts.
//
// Customer        → the lead carries on; the approved welcome goes out if
//                   planCallerWelcome says so. One tap sends at most one.
// Vendor/Staff/…  → the lead is closed as "Not a customer", hidden from every
//                   list and report, and the number is remembered so its calls
//                   never make a lead again. Nothing is deleted: Undo restores
//                   the lead, its status and its open tasks.
// ============================================================

import { revalidatePath } from "next/cache";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity-logger";
import { canChangeLeadAsync, canViewLeadAsync, leadViewer, NOT_YOUR_LEAD } from "@/lib/crm/lead-viewer";
import { isPhoneLead } from "@/lib/crm/call-lead";
import { recordLeadChange } from "@/lib/crm/lead-history";
import { welcomeGreetingName } from "@/lib/crm/greeting-name";
import { planCallerWelcome } from "@/lib/crm/caller-welcome";
import {
  CALLER_TYPES,
  CALLER_TYPE_LABEL,
  CALLER_WELCOME_WINDOW_MS,
  NON_CUSTOMER_TYPES,
  isNonCustomerType,
  phoneKey,
  type CallerType,
  type NonCustomerType,
} from "@/lib/crm/caller-type";

const LOST_PREFIX = "Not a customer";

function refresh(leadId: string) {
  revalidatePath("/leads");
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/leads/not-customers");
}

async function requireUpdater() {
  const session = await auth();
  if (!session?.user?.id) return { ok: false as const, error: "Unauthorized" };
  if (!hasPermission(session.user.role, "leads:update")) {
    return { ok: false as const, error: "Insufficient permissions" };
  }
  return { ok: true as const, user: session.user, userId: session.user.id as string };
}

export type MarkCallerResult =
  | { success: true; welcome: "sent" | "failed" | "none"; detail: string | null }
  | { success: false; error: string };

export async function markLeadCaller(leadId: string, type: CallerType): Promise<MarkCallerResult> {
  try {
    const gate = await requireUpdater();
    if (!gate.ok) return { success: false, error: gate.error };
    if (!(CALLER_TYPES as readonly string[]).includes(type)) return { success: false, error: "Unknown choice" };

    const lead = await prisma.lead.findFirst({
      where: { id: leadId, deletedAt: null },
      include: {
        contact: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } },
        deal: { select: { id: true } },
        quotes: { select: { id: true }, take: 1 },
        salesQuotations: { select: { id: true }, take: 1 },
      },
    });
    if (!lead) return { success: false, error: "Lead not found" };
    if (!(await canChangeLeadAsync(await leadViewer(gate.user), lead))) return { success: false, error: NOT_YOUR_LEAD };
    if (!isPhoneLead(lead.source)) return { success: false, error: "This lead did not come from a call" };

    const now = new Date();
    const stamp = { callerType: type, callerTypeAt: now, callerTypeById: gate.userId };

    if (!isNonCustomerType(type)) {
      const plan = await planCallerWelcome(lead, now);
      // Two people tapping at once: only the first one sends.
      const first = await prisma.lead.updateMany({
        where: { id: lead.id, deletedAt: null, callerType: null },
        data: stamp,
      });
      if (first.count === 0) return { success: true, welcome: "none", detail: "already marked" };
      await logActivity({
        userId: gate.userId,
        action: "caller_marked",
        entityType: "Lead",
        entityId: lead.id,
        changes: { caller: CALLER_TYPE_LABEL[type] },
      });
      const result = await welcomeCustomer(lead, plan, now);
      refresh(lead.id);
      return { success: true, ...result };
    }

    if (lead.status === "WON" || lead.deal || lead.quotes.length > 0 || lead.salesQuotations.length > 0) {
      return { success: false, error: "This lead has a deal or a quotation, so it is a customer." };
    }

    const key = phoneKey(lead.contact.phone);
    const name = `${lead.contact.firstName} ${lead.contact.lastName}`.trim() || null;
    const marked = await prisma.$transaction(async (tx) => {
      const res = await tx.lead.updateMany({
        where: {
          id: lead.id,
          deletedAt: null,
          status: lead.status,
          deal: { is: null },
          quotes: { none: {} },
          salesQuotations: { none: {} },
        },
        data: {
          ...stamp,
          callerPrevStatus: lead.status,
          status: "LOST",
          lostReason: lead.lostReason ?? `${LOST_PREFIX}: ${CALLER_TYPE_LABEL[type]}`,
          deletedAt: now,
        },
      });
      if (res.count === 0) return false;
      await recordLeadChange(tx, {
        leadId: lead.id,
        before: { status: lead.status },
        after: { status: "LOST" },
        via: "caller_type",
        actorId: gate.userId,
        actorName: gate.user.name,
      });
      if (key) {
        const row = { kind: type, name, leadId: lead.id, markedById: gate.userId };
        await tx.nonCustomerNumber.upsert({ where: { phoneKey: key }, create: { phoneKey: key, ...row }, update: row });
      }
      // Nobody should be reminded to call a vendor back. Same timestamp as the
      // mark, so Undo reopens exactly these.
      await tx.task.updateMany({
        where: { leadId: lead.id, status: { not: "DONE" } },
        data: { status: "DONE", completedAt: now },
      });
      await tx.cadenceEnrollment.updateMany({
        where: { entityId: lead.id, status: { in: ["ACTIVE", "PAUSED"] } },
        data: { status: "STOPPED", exitReason: LOST_PREFIX },
      });
      return true;
    });
    if (!marked) return { success: false, error: "This lead just changed. Refresh and try again." };

    await logActivity({
      userId: gate.userId,
      action: "caller_marked",
      entityType: "Lead",
      entityId: lead.id,
      changes: { caller: CALLER_TYPE_LABEL[type] },
    });
    refresh(lead.id);
    return { success: true, welcome: "none", detail: key ? null : "no phone number to remember" };
  } catch (error) {
    console.error("[MARK_LEAD_CALLER_ERROR]", error);
    return { success: false, error: "Could not save. Try again." };
  }
}

type LeadForWelcome = {
  id: string;
  contactId: string;
  source: string;
  eventType: string | null;
  status: string;
  guestCount: number | null;
  score: number;
  area: string | null;
  createdAt: Date;
  assignedToId: string | null;
  contact: { firstName: string; email: string | null };
};

/** What capture held back for a call: welcome, welcome email, follow-up series. */
async function welcomeCustomer(
  lead: LeadForWelcome,
  plan: Awaited<ReturnType<typeof planCallerWelcome>>,
  now: Date,
): Promise<{ welcome: "sent" | "failed" | "none"; detail: string | null }> {
  // The mark is saved; nothing below may turn it into an error.
  try {
    const { sendWelcomeWhatsApp } = await import("@/lib/lead-capture");
    let out: { welcome: "sent" | "failed" | "none"; detail: string | null } = {
      welcome: "none",
      detail: plan.send ? null : plan.reason,
    };
    if (plan.send) {
      const sent = await sendWelcomeWhatsApp(
        plan.phone,
        plan.templateName,
        welcomeGreetingName(lead.contact.firstName),
        lead.contactId,
      );
      const row = {
        status: sent.sent ? ("SENT" as const) : ("FAILED" as const),
        templateName: plan.templateName,
        sentAt: sent.sent ? new Date() : null,
        whatsappMessageId: sent.messageId,
        failReason: sent.error,
      };
      await prisma.leadFirstResponse.upsert({
        where: { leadId: lead.id },
        create: { leadId: lead.id, channel: "WHATSAPP", assignedToId: lead.assignedToId, ...row },
        update: row,
      });
      out = { welcome: sent.sent ? "sent" : "failed", detail: sent.error };
    }
    // An old call marked today must not start a "thanks for your enquiry" series.
    if (now.getTime() - lead.createdAt.getTime() <= CALLER_WELCOME_WINDOW_MS) {
      if (lead.contact.email) {
        const { sendLeadWelcomeEmail } = await import("@/lib/crm/lead-welcome-email");
        await sendLeadWelcomeEmail(lead.id);
      }
      const { autoEnrollLeadIntoCadences } = await import("@/lib/lead-pipeline");
      await autoEnrollLeadIntoCadences(lead);
    }
    return out;
  } catch (e) {
    console.error("[MARK_LEAD_CALLER_WELCOME]", e);
    return { welcome: "failed", detail: "The welcome could not be sent." };
  }
}

/** Put a lead marked vendor / staff / other back exactly as it was, and forget the number. */
export async function undoNotCustomer(leadId: string): Promise<{ success: true } | { success: false; error: string }> {
  try {
    const gate = await requireUpdater();
    if (!gate.ok) return { success: false, error: gate.error };
    const lead = await prisma.lead.findFirst({
      where: { id: leadId, callerType: { in: [...NON_CUSTOMER_TYPES] } },
      include: { contact: { select: { phone: true } } },
    });
    if (!lead) return { success: false, error: "Lead not found" };
    if (!(await canChangeLeadAsync(await leadViewer(gate.user), lead))) return { success: false, error: NOT_YOUR_LEAD };
    const key = phoneKey(lead.contact.phone);
    const restoredStatus = lead.callerPrevStatus ?? "NEW";
    await prisma.$transaction(async (tx) => {
      const res = await tx.lead.updateMany({
        where: { id: lead.id, callerType: lead.callerType },
        data: {
          status: restoredStatus,
          ...(lead.lostReason?.startsWith(LOST_PREFIX) ? { lostReason: null } : {}),
          deletedAt: null,
          callerType: null,
          callerTypeAt: null,
          callerTypeById: null,
          callerPrevStatus: null,
        },
      });
      if (res.count === 0) return;
      await recordLeadChange(tx, {
        leadId: lead.id,
        before: { status: lead.status },
        after: { status: restoredStatus },
        via: "caller_type_undo",
        actorId: gate.userId,
        actorName: gate.user.name,
      });
      await tx.nonCustomerNumber.deleteMany({
        where: { OR: [{ leadId: lead.id }, ...(key ? [{ phoneKey: key }] : [])] },
      });
      if (lead.callerTypeAt) {
        await tx.task.updateMany({
          where: { leadId: lead.id, status: "DONE", completedAt: lead.callerTypeAt },
          data: { status: "TODO", completedAt: null },
        });
      }
    });
    await logActivity({ userId: gate.userId, action: "caller_mark_undone", entityType: "Lead", entityId: lead.id });
    refresh(lead.id);
    return { success: true };
  } catch (error) {
    console.error("[UNDO_NOT_CUSTOMER_ERROR]", error);
    return { success: false, error: "Could not undo. Try again." };
  }
}

export interface NotCustomerRow {
  id: string;
  name: string;
  phone: string | null;
  kind: NonCustomerType;
  markedAt: string | null;
  markedBy: string | null;
  /** Calls logged with this contact, so it is clear the calls are still kept. */
  calls: number;
}

/** One marked lead, for its own page. Null when it isn't marked or isn't theirs to see. */
export async function getNotCustomer(leadId: string): Promise<NotCustomerRow | null> {
  const res = await getNotCustomers(leadId);
  return res.success ? (res.data[0] ?? null) : null;
}

export async function getNotCustomers(
  leadId?: string,
): Promise<{ success: true; data: NotCustomerRow[] } | { success: false; error: string }> {
  const session = await auth();
  if (!session?.user) return { success: false, error: "Unauthorized" };
  if (!hasPermission(session.user.role, "leads:read")) return { success: false, error: "Insufficient permissions" };

  const rows = await prisma.lead.findMany({
    where: { callerType: { in: [...NON_CUSTOMER_TYPES] }, ...(leadId ? { id: String(leadId) } : {}) },
    orderBy: { callerTypeAt: "desc" },
    take: 1000,
    select: {
      id: true,
      callerType: true,
      callerTypeAt: true,
      callerTypeById: true,
      assignedToId: true,
      salesTeam: true,
      preferredVenueId: true,
      contactId: true,
      contact: { select: { firstName: true, lastName: true, phone: true } },
    },
  });
  const viewer = await leadViewer(session.user);
  const visible: typeof rows = [];
  for (const r of rows) if (await canViewLeadAsync(viewer, r)) visible.push(r);

  const [users, calls] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: visible.map((r) => r.callerTypeById).filter((v): v is string => !!v) } },
      select: { id: true, name: true },
    }),
    prisma.callLog.groupBy({
      by: ["contactId"],
      where: { contactId: { in: visible.map((r) => r.contactId) } },
      _count: { _all: true },
    }),
  ]);
  const nameOf = new Map(users.map((u) => [u.id, u.name]));
  const callsOf = new Map(calls.map((c) => [c.contactId, c._count._all]));
  return {
    success: true,
    data: visible.map((r) => ({
      id: r.id,
      name: `${r.contact.firstName} ${r.contact.lastName}`.trim() || "Unknown caller",
      phone: r.contact.phone,
      kind: r.callerType as NonCustomerType,
      markedAt: r.callerTypeAt?.toISOString() ?? null,
      markedBy: (r.callerTypeById && nameOf.get(r.callerTypeById)) || null,
      calls: callsOf.get(r.contactId) ?? 0,
    })),
  };
}
