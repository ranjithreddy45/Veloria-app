"use server";

import { auth } from "@/../auth";
import { scheduleLeadsAssignedNotify } from "@/lib/crm/lead-assigned-notify";
import { hasPermission } from "@/lib/permissions";
import { changeableLeadIds, NOT_YOUR_LEAD } from "@/lib/crm/lead-viewer";
import { prisma } from "@/lib/prisma";
import { logActivity } from "@/lib/activity-logger";
import {
  bulkUpdateContactsSchema,
  bulkDeleteSchema,
  bulkUpdateLeadsSchema,
  bulkAssignLeadsSchema,
  bulkEnrollCadenceSchema,
  bulkChangeLeadStatusSchema,
  type BulkUpdateContactsInput,
  type BulkDeleteInput,
  type BulkUpdateLeadsInput,
  type BulkAssignLeadsInput,
  type BulkEnrollCadenceInput,
  type BulkChangeLeadStatusInput,
} from "@/schemas/bulk.schema";
import { revalidatePath } from "next/cache";

import { guardLeadStatusChangeMany } from "@/lib/crm/lead-status";
import { tryRecordLeadChanges, type LeadChange } from "@/lib/crm/lead-history";
import { LOST_REASON_NEEDED, lostHistoryNote, lostLeadData, lostReasonOf, reopenedLeadData } from "@/lib/crm/lost-reasons";
import { REASSIGN_DENIED } from "@/lib/crm/owner-rule";
import { venueScopeFor } from "@/lib/crm-venue/scope";
import { filterContactIdsInScope, filterLeadIdsInScope } from "@/lib/crm-venue-leads/ids";
import { missedCallersKeptText, missedCallersToKeep } from "@/lib/crm/missed-caller-guard";
import { salesAccountabilityOn } from "@/lib/sales-ops/access.server";
import { protectedFromDelete, trashLeads } from "@/lib/sales-ops/deletions.server";
import { checkReason, DELETE_REASON_NEEDED, DELETE_REASONS } from "@/lib/sales-ops/rules";
import { salesStatusProblems, UNPAID_ONE_BY_ONE } from "@/lib/sales-ops/status-gate.server";

// Roles a lead may be assigned to — mirrors ASSIGNABLE_ROLES in lead.actions.ts
// so bulk-assign can't route leads to a deleted/disabled/non-sales user.
const ASSIGNABLE_ROLES = ["SALES_EXEC", "SALES_HEAD", "EVENT_COORDINATOR", "ADMIN", "SUPER_ADMIN", "CUSTOMER_RELATIONSHIP_MANAGER"];

// Returns an error string if the id is not a real, active, assignable user; null if OK.
async function assigneeInvalid(userId: string): Promise<string | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, isActive: true },
  });
  if (!u || !u.isActive || !ASSIGNABLE_ROLES.includes(u.role)) {
    return "Assigned user is invalid or not assignable.";
  }
  return null;
}

// ============================================================
// Bulk Update Contacts
// ============================================================

export async function bulkUpdateContacts(
  input: BulkUpdateContactsInput
): Promise<{ success: true; data: { count: number } } | { success: false; error: string }> {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "contacts:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = bulkUpdateContactsSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false as const, error: parsed.error.issues[0]?.message ?? "Validation failed" };
    }

    const { data } = parsed.data;
    // CRM venue scope: only contacts they can see (unchanged for other roles).
    const ids = await filterContactIdsInScope(await venueScopeFor(session.user), parsed.data.ids);

    const result = await prisma.contact.updateMany({
      where: { id: { in: ids } },
      data: {
        ...(data.type !== undefined && { type: data.type }),
        ...(data.isActive !== undefined && { isActive: data.isActive }),
      },
    });

    // Log activity for each — await so the audit trail completes before the
    // action returns (serverless can freeze the function once we respond).
    await Promise.all(
      ids.map((id) =>
        logActivity({
          action: "BULK_UPDATE",
          entityType: "contact",
          entityId: id,
          changes: data,
          userId: session.user.id,
        })
      )
    );

    return { success: true as const, data: { count: result.count } };
  } catch (error) {
    console.error("bulkUpdateContacts error:", error);
    return { success: false as const, error: "Failed to update contacts" };
  }
}

// ============================================================
// Bulk Delete Contacts
// ============================================================

export async function bulkDeleteContacts(
  input: BulkDeleteInput
): Promise<{ success: true; data: { count: number } } | { success: false; error: string }> {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "contacts:delete")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = bulkDeleteSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false as const, error: parsed.error.issues[0]?.message ?? "Validation failed" };
    }

    // Soft-delete (set deletedAt) rather than a hard deleteMany: contacts are
    // referenced by leads/bookings/invoices via FKs, so a hard delete throws a
    // constraint violation ("Failed to delete contacts"). Soft-delete is
    // reversible from Trash and never orphans a referencing row. Only touch
    // rows not already trashed so the count is accurate.
    const result = await prisma.contact.updateMany({
      where: { id: { in: parsed.data.ids }, deletedAt: null },
      data: { deletedAt: new Date() },
    });

    await Promise.all(
      parsed.data.ids.map((id) =>
        logActivity({
          action: "BULK_DELETE",
          entityType: "contact",
          entityId: id,
          userId: session.user.id,
        })
      )
    );

    revalidatePath("/contacts");
    revalidatePath("/settings/trash");
    return { success: true as const, data: { count: result.count } };
  } catch (error) {
    console.error("bulkDeleteContacts error:", error);
    return { success: false as const, error: "Failed to delete contacts" };
  }
}

/**
 * Give the selected leads to one person, recording each lead's own previous
 * owner. The write only takes a lead still held by the owner that was read; one
 * a colleague moved in between is read again and then taken, so the history
 * reads A → B, B → C rather than skipping B. A lead this person already owned
 * is never written.
 *
 * Returns how many of the ids exist, and the leads that changed hands and are
 * not in Trash (the ones the new owner is told about; history covers them all).
 */
async function handOverLeads(
  ids: string[],
  ownerId: string,
  actor: { id: string; name?: string | null },
): Promise<{ selected: number; changed: string[] }> {
  let selected = 0;
  const changed: string[] = [];
  const done: LeadChange[] = [];
  let todo = ids;

  try {
    for (let round = 1; todo.length > 0; round++) {
      const found = await prisma.lead.findMany({
        where: { id: { in: todo } },
        select: { id: true, assignedToId: true, deletedAt: true },
      });
      if (round === 1) selected = found.length;
      const pending = found.filter((l) => l.assignedToId !== ownerId);
      if (pending.length === 0) break;
      if (round > 5) {
        // The same leads moved under us again and again: leave them with
        // whoever keeps taking them, and still tell the owner about the rest.
        console.error("[BULK_ASSIGN_CONTENDED]", pending.map((l) => l.id));
        break;
      }

      const byOwner = new Map<string | null, string[]>();
      for (const l of pending) byOwner.set(l.assignedToId, [...(byOwner.get(l.assignedToId) ?? []), l.id]);
      const assignedAt = new Date();
      const { count } = await prisma.lead.updateMany({
        where: { OR: [...byOwner].map(([from, leadIds]) => ({ id: { in: leadIds }, assignedToId: from })) },
        data: { assignedToId: ownerId, assignedAt },
      });

      let moved = pending;
      if (count !== pending.length) {
        const stamped = await prisma.lead.findMany({
          where: { id: { in: pending.map((l) => l.id) }, assignedToId: ownerId, assignedAt },
          select: { id: true },
        });
        const movedIds = new Set(stamped.map((l) => l.id));
        moved = pending.filter((l) => movedIds.has(l.id));
      }
      for (const l of moved) {
        done.push({ leadId: l.id, before: { assignedToId: l.assignedToId }, after: { assignedToId: ownerId } });
        if (!l.deletedAt) changed.push(l.id);
      }
      todo = pending.filter((l) => !moved.includes(l)).map((l) => l.id);
    }
  } finally {
    // Also when a later round fails: the leads already taken did change hands.
    await tryRecordLeadChanges(prisma, done, { via: "bulk", actorId: actor.id, actorName: actor.name });
  }
  return { selected, changed };
}

// ============================================================
// Bulk Update Leads
// ============================================================

export async function bulkUpdateLeads(
  input: BulkUpdateLeadsInput
): Promise<{ success: true; data: { count: number } } | { success: false; error: string }> {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = bulkUpdateLeadsSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false as const, error: parsed.error.issues[0]?.message ?? "Validation failed" };
    }

    const { data } = parsed.data;
    // Bulk un-assign is not offered. An empty owner is refused before anything
    // is written, so the rest of the payload cannot be half applied.
    if (data.assignedToId === "") {
      return { success: false as const, error: "Failed to update leads" };
    }
    // CRM venue scope: only leads they can see, and no reassigning without
    // leads:assign (unchanged for other roles).
    const scope = await venueScopeFor(session.user);
    if (scope.scoped && data.assignedToId !== undefined && !hasPermission(session.user.role, "leads:assign")) {
      return { success: false as const, error: REASSIGN_DENIED };
    }
    const ids = await changeableLeadIds(session.user, await filterLeadIdsInScope(scope, parsed.data.ids));
    if (ids.length === 0) return { success: false as const, error: NOT_YOUR_LEAD };

    // When the payload carries a status, the same hard rule applies here as
    // everywhere else — this action is exported, so it is a real way in even
    // though no screen calls it today. Leads that cannot take the status keep
    // their current one; the rest of the payload still applies to all of them.
    let statusIds = ids;
    let stampsById = new Map<string, { qualifiedAt?: Date; wonAt?: Date; closedOn?: Date | null }>();
    let fromStatus = new Map<string, string>();
    if (data.status !== undefined) {
      const { allowed } = await guardLeadStatusChangeMany(prisma, ids, data.status);
      const refused = await salesStatusProblems(allowed.map((a) => a.id), data.status);
      statusIds = allowed.map((a) => a.id).filter((id) => !refused.has(id));
      stampsById = new Map(allowed.map((a) => [a.id, a.stamps]));
      fromStatus = new Map(allowed.map((a) => [a.id, a.from]));
    }

    const handover = data.assignedToId ? await handOverLeads(ids, data.assignedToId, session.user) : null;
    const changingHands = handover?.changed ?? [];

    // The rest of the payload. The owner is not written again here: that would
    // undo, unrecorded, a colleague's reassignment made a moment ago.
    let count = handover?.selected ?? 0;
    if (data.source !== undefined || !handover) {
      const result = await prisma.lead.updateMany({
        where: { id: { in: ids } },
        data: { ...(data.source !== undefined && { source: data.source }) },
      });
      count = result.count;
    }

    if (data.assignedToId && changingHands.length > 0) {
      // One notification per channel for the whole batch (app, email, WhatsApp).
      scheduleLeadsAssignedNotify({
        leadIds: changingHands,
        assigneeId: data.assignedToId,
        assignedById: session.user.id,
      });
    }

    // Status (and its once-only timestamps) go on per lead.
    if (data.status !== undefined) {
      const done: LeadChange[] = [];
      try {
        for (const id of statusIds) {
          await prisma.lead.update({
            where: { id },
            data: { status: data.status, ...(stampsById.get(id) ?? {}) },
          });
          done.push({ leadId: id, before: { status: fromStatus.get(id) }, after: { status: data.status } });
        }
      } finally {
        // Also when the loop stops half way: the leads already written changed.
        await tryRecordLeadChanges(prisma, done, {
          via: "bulk",
          actorId: session.user.id,
          actorName: session.user.name,
        });
      }
    }

    await Promise.all(
      ids.map((id) =>
        logActivity({
          action: "BULK_UPDATE",
          entityType: "lead",
          entityId: id,
          changes: data,
          userId: session.user.id,
        })
      )
    );

    return { success: true as const, data: { count } };
  } catch (error) {
    console.error("bulkUpdateLeads error:", error);
    return { success: false as const, error: "Failed to update leads" };
  }
}

// ============================================================
// Bulk Assign Leads
// ============================================================

export async function bulkAssignLeads(
  input: BulkAssignLeadsInput
): Promise<{ success: true; data: { count: number } } | { success: false; error: string }> {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:assign")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = bulkAssignLeadsSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false as const, error: parsed.error.issues[0]?.message ?? "Validation failed" };
    }

    // Reject a tampered assignedToId before mutating: mirror the single-assign
    // guard so leads can't be routed to a deleted/disabled/non-sales user.
    const badAssignee = await assigneeInvalid(parsed.data.assignedToId);
    if (badAssignee) {
      return { success: false as const, error: badAssignee };
    }

    const { selected, changed: changingHands } = await handOverLeads(
      parsed.data.ids,
      parsed.data.assignedToId,
      session.user,
    );

    if (changingHands.length > 0) {
      // One notification per channel for the whole batch (app, email, WhatsApp).
      scheduleLeadsAssignedNotify({
        leadIds: changingHands,
        assigneeId: parsed.data.assignedToId,
        assignedById: session.user.id,
      });
    }

    await Promise.all(
      parsed.data.ids.map((id) =>
        logActivity({
          action: "BULK_ASSIGN",
          entityType: "lead",
          entityId: id,
          changes: { assignedToId: parsed.data.assignedToId },
          userId: session.user.id,
        })
      )
    );

    revalidatePath("/leads");
    return { success: true as const, data: { count: selected } };
  } catch (error) {
    console.error("bulkAssignLeads error:", error);
    return { success: false as const, error: "Failed to assign leads" };
  }
}

// ============================================================
// Bulk Delete Leads
// ============================================================

export async function bulkDeleteLeads(
  input: BulkDeleteInput & { reason?: string; note?: string }
): Promise<
  // kept: leads with a deal or a payment. missedKept: why missed callers were left alone.
  { success: true; data: { count: number; kept?: number; missedKept?: string } } | { success: false; error: string }
> {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:delete")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = bulkDeleteSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false as const, error: parsed.error.issues[0]?.message ?? "Validation failed" };
    }

    // Sales accountability: a reason, and never a lead with a deal or money on it.
    const accountable = await salesAccountabilityOn();
    const why = accountable ? checkReason(DELETE_REASONS, input, DELETE_REASON_NEEDED) : null;
    if (why && !why.ok) return { success: false as const, error: why.error };

    // A caller we missed stays until someone calls back or says who it was.
    const missed = await missedCallersToKeep(parsed.data.ids);
    const missedKept = missed.size > 0 ? missedCallersKeptText(missed.size) : undefined;
    const ids = [...new Set(parsed.data.ids)].filter((id) => !missed.has(id));
    if (ids.length === 0) return { success: true as const, data: { count: 0, missedKept } };

    if (why?.ok) {
      const keep = await protectedFromDelete(ids);
      const wanted = ids.filter((id) => !keep.has(id));
      if (wanted.length === 0 && !missedKept) return { success: false as const, error: "These leads have a deal or a payment, so they can't be deleted." };
      const gone = await trashLeads(wanted, why, { id: session.user.id, name: session.user.name });
      await Promise.all(gone.map((id) => logActivity({ action: "BULK_DELETE", entityType: "lead", entityId: id, userId: session.user.id })));
      revalidatePath("/leads");
      revalidatePath("/settings/trash");
      return { success: true as const, data: { count: gone.length, kept: keep.size, missedKept } };
    }

    // Soft-delete (set deletedAt) rather than a hard deleteMany: leads are
    // referenced by deals/quotations/activities via FKs, so a hard delete
    // throws a constraint violation ("Failed to delete leads"). Soft-delete is
    // reversible from Trash and matches the single-row deleteLead path.
    const result = await prisma.lead.updateMany({
      where: { id: { in: ids }, deletedAt: null },
      data: { deletedAt: new Date() },
    });

    await Promise.all(
      ids.map((id) =>
        logActivity({
          action: "BULK_DELETE",
          entityType: "lead",
          entityId: id,
          userId: session.user.id,
        })
      )
    );

    revalidatePath("/leads");
    revalidatePath("/settings/trash");
    return { success: true as const, data: { count: result.count, missedKept } };
  } catch (error) {
    console.error("bulkDeleteLeads error:", error);
    return { success: false as const, error: "Failed to delete leads" };
  }
}

// ============================================================
// Bulk Enroll Leads in Cadence
// ============================================================

export async function bulkEnrollInCadence(
  input: BulkEnrollCadenceInput
): Promise<{ success: true; data: { count: number } } | { success: false; error: string }> {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = bulkEnrollCadenceSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false as const, error: parsed.error.issues[0]?.message ?? "Validation failed" };
    }

    const { cadenceId } = parsed.data;
    // CRM venue scope: only leads they can see (unchanged for other roles).
    const ids = await changeableLeadIds(session.user, await filterLeadIdsInScope(await venueScopeFor(session.user), parsed.data.ids));
    if (ids.length === 0) return { success: false as const, error: NOT_YOUR_LEAD };

    // Verify cadence exists
    const cadence = await prisma.cadence.findUnique({
      where: { id: cadenceId },
      select: { id: true, name: true },
    });

    if (!cadence) {
      return { success: false as const, error: "Cadence not found" };
    }

    // Get leads with their contacts
    const leads = await prisma.lead.findMany({
      where: { id: { in: ids } },
      select: { id: true, contactId: true },
    });

    // Create cadence enrollments for each lead's contact
    let enrolledCount = 0;
    for (const lead of leads) {
      try {
        // Check if already enrolled
        const existing = await prisma.cadenceEnrollment.findFirst({
          where: {
            cadenceId,
            entityId: lead.contactId,
            status: { in: ["ACTIVE", "PAUSED"] },
          },
        });

        if (!existing) {
          await prisma.cadenceEnrollment.create({
            data: {
              cadenceId,
              entityId: lead.contactId,
              enrolledById: session.user.id,
              status: "ACTIVE",
              currentStepOrder: 0,
            },
          });
          enrolledCount++;
        }
      } catch {
        // Skip individual enrollment failures
      }
    }

    await Promise.all(
      ids.map((id) =>
        logActivity({
          action: "BULK_ENROLL_CADENCE",
          entityType: "lead",
          entityId: id,
          changes: { cadenceId, cadenceName: cadence.name },
          userId: session.user.id,
        })
      )
    );

    revalidatePath("/leads");
    return { success: true as const, data: { count: enrolledCount } };
  } catch (error) {
    console.error("bulkEnrollInCadence error:", error);
    return { success: false as const, error: "Failed to enroll in cadence" };
  }
}

// ============================================================
// Bulk Change Lead Status
// ============================================================

export async function bulkChangeLeadStatus(
  input: BulkChangeLeadStatusInput
): Promise<
  | { success: true; data: { count: number; skipped: number; skippedReason?: string } }
  | { success: false; error: string }
> {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "leads:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = bulkChangeLeadStatusSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false as const, error: parsed.error.issues[0]?.message ?? "Validation failed" };
    }

    const { status } = parsed.data;
    // One reason for the whole batch, the same rule as a single lead.
    const lost = status === "LOST" ? lostReasonOf(parsed.data.lostReason) : null;
    if (status === "LOST" && !lost) return { success: false as const, error: LOST_REASON_NEEDED };
    // CRM venue scope: only leads they can see (unchanged for other roles).
    const seen = await filterLeadIdsInScope(await venueScopeFor(session.user), parsed.data.ids);
    const ids = await changeableLeadIds(session.user, seen);
    if (ids.length === 0) return { success: false as const, error: NOT_YOUR_LEAD };
    const notTheirs = seen.length - ids.length;

    // A lead can't be marked Won without an owner (SCRM-004) — accountability for the close.
    // Mirror the single-lead updateLeadStatus guard so bulk ops can't bypass it.
    if (status === "WON") {
      const unassigned = await prisma.lead.count({
        where: { id: { in: ids }, assignedToId: null },
      });
      if (unassigned > 0) {
        return {
          success: false as const,
          error: "Assign an owner to every selected lead before marking them Won.",
        };
      }
    }

    // Qualified and Won are hard statuses. A batch cannot fail as a whole —
    // refusing forty leads because one lacks a guest count would just push
    // people back to changing them one at a time — so the ineligible ones are
    // left alone and counted, and the caller says how many were skipped.
    const ruled = await guardLeadStatusChangeMany(prisma, ids, status);
    const refused = await salesStatusProblems(ruled.allowed.map((l) => l.id), status);
    const guarded = {
      allowed: ruled.allowed.filter((l) => !refused.has(l.id)),
      blocked: [...ruled.blocked, ...[...refused].map(([id, why]) => ({ id, error: status === "WON" ? UNPAID_ONE_BY_ONE : why }))],
    };
    const { blocked } = guarded;
    // Already Lost: its own reason stays as it was.
    const allowed = lost ? guarded.allowed.filter((l) => l.from !== "LOST") : guarded.allowed;

    if (allowed.length === 0) {
      return {
        success: false as const,
        error:
          blocked[0]?.error ??
          (lost && guarded.allowed.length > 0 ? "The selected leads are already Lost." : "None of the selected leads can take that status yet."),
      };
    }

    // Written one at a time rather than with updateMany, because each lead
    // carries its own first-qualified / first-won timestamp.
    const done: LeadChange[] = [];
    try {
      for (const lead of allowed) {
        await prisma.lead.update({
          where: { id: lead.id },
          data: {
            status,
            ...lead.stamps,
            ...(lost ? lostLeadData(lost, lead.quality) : lead.from === "LOST" ? reopenedLeadData({ ...lead, leadQuality: lead.quality }) : {}),
          },
        });
        done.push({ leadId: lead.id, before: { status: lead.from }, after: { status } });
      }
    } finally {
      // Also when the loop stops half way: the leads already written changed.
      await tryRecordLeadChanges(prisma, done, {
        via: "bulk",
        actorId: session.user.id,
        actorName: session.user.name,
        note: lost ? lostHistoryNote(lost, parsed.data.lostNote) : null,
      });
    }

    await Promise.all(
      allowed.map((lead) =>
        logActivity({
          action: "BULK_STATUS_CHANGE",
          entityType: "lead",
          entityId: lead.id,
          changes: { status },
          userId: session.user.id,
        })
      )
    );

    revalidatePath("/leads");
    return {
      success: true as const,
      data: {
        count: allowed.length,
        skipped: blocked.length + notTheirs,
        skippedReason: blocked[0]?.error ?? (notTheirs > 0 ? NOT_YOUR_LEAD : undefined),
      },
    };
  } catch (error) {
    console.error("bulkChangeLeadStatus error:", error);
    return { success: false as const, error: "Failed to change lead status" };
  }
}
