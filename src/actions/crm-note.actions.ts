"use server";

// ============================================================
// CRM notes + call logs — editable, multiple per lead, inquiry or enquiry
// (Contact). All three scopes share one thread model; only the owning FK and
// the permission gate differ.
// ============================================================

import { auth } from "@/../auth";
import { recordFirstContact } from "@/lib/crm/first-contact";
import { touchLead } from "@/lib/crm/engagement";
import { callOutcomeReachedCustomer, isCallOutcome } from "@/lib/crm/call-outcome";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { venueScopeFor } from "@/lib/crm-venue/scope";
import { parentInScope } from "@/lib/crm-venue-leads/ids";

/** A lead's timeline is a record: notes on it are never edited or deleted. */
const LEAD_NOTE_FIXED = "Notes on a lead can't be changed or deleted. Add a new note with the correction.";

type Result<T> = { success: true; data: T } | { success: false; error: string };

async function requireUser() {
  const s = await auth();
  if (!s?.user?.id) return null;
  return s.user as { id: string; name?: string | null; role?: string };
}

/** Which permission guards this thread. Enquiry (Contact) threads are gated on
 *  contacts:* — some roles can read/write contacts without any lead access, so
 *  reusing leads:* here would lock them out of their own enquiry notes. */
function scopeOf(params: { leadId?: string; inquiryId?: string; contactId?: string }) {
  if (params.leadId || params.inquiryId) {
    return { ok: true as const, read: "leads:read" as const, write: "leads:update" as const };
  }
  if (params.contactId) {
    return { ok: true as const, read: "contacts:read" as const, write: "contacts:update" as const };
  }
  return { ok: false as const };
}

/** Revalidate every surface a note on this record can appear on. */
function revalidateScope(scope: { leadId?: string | null; contactId?: string | null }) {
  if (scope.leadId) revalidatePath(`/leads/${scope.leadId}`);
  if (scope.contactId) revalidatePath(`/contacts/${scope.contactId}`);
  revalidatePath("/inquiries");
}

export interface CrmNoteDTO {
  id: string;
  kind: "NOTE" | "CALL";
  body: string;
  callOutcome: string | null;
  authorId: string;
  authorName: string | null;
  createdAt: string;
  editedAt: string | null;
  canEdit: boolean;
}

function dto(n: { id: string; leadId: string | null; kind: string; body: string; callOutcome: string | null; authorId: string; createdAt: Date; editedAt: Date | null }, authorName: string | null, meId: string, isAdmin: boolean): CrmNoteDTO {
  return {
    id: n.id, kind: n.kind as "NOTE" | "CALL", body: n.body, callOutcome: n.callOutcome,
    authorId: n.authorId, authorName, createdAt: n.createdAt.toISOString(),
    editedAt: n.editedAt ? n.editedAt.toISOString() : null,
    canEdit: !n.leadId && (isAdmin || n.authorId === meId),
  };
}

/** All notes/calls for a lead, an inquiry or an enquiry (Contact), newest first. */
export async function listCrmNotes(params: { leadId?: string; inquiryId?: string; contactId?: string }): Promise<Result<CrmNoteDTO[]>> {
  const u = await requireUser();
  if (!u) return { success: false, error: "Unauthorized" };
  const scope = scopeOf(params);
  if (!scope.ok) return { success: false, error: "A lead or enquiry is required." };
  if (!hasPermission(u.role ?? "", scope.read)) return { success: false, error: "Insufficient permissions" };
  // CRM venue scope: only a lead / enquiry / inquiry they can see (no-op for other roles).
  if (!(await parentInScope(await venueScopeFor(u), params))) {
    return { success: false, error: "A lead or enquiry is required." };
  }

  const rows = await prisma.crmNote.findMany({
    where: {
      leadId: params.leadId ?? undefined,
      inquiryId: params.inquiryId ?? undefined,
      contactId: params.contactId ?? undefined,
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const authorIds = [...new Set(rows.map((r) => r.authorId))];
  const authors = await prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } });
  const nameById = new Map(authors.map((a) => [a.id, a.name]));
  const isAdmin = u.role === "ADMIN" || u.role === "SUPER_ADMIN";
  return { success: true, data: rows.map((r) => dto(r, nameById.get(r.authorId) ?? null, u.id, isAdmin)) };
}

export async function addCrmNote(input: {
  leadId?: string; inquiryId?: string; contactId?: string; kind?: "NOTE" | "CALL"; body: string; callOutcome?: string | null;
}): Promise<Result<{ id: string }>> {
  const u = await requireUser();
  if (!u) return { success: false, error: "Unauthorized" };
  const scope = scopeOf(input);
  if (!scope.ok) return { success: false, error: "A lead or enquiry is required." };
  if (!hasPermission(u.role ?? "", scope.write)) return { success: false, error: "You don't have permission to add notes." };
  // CRM venue scope: only on a lead / enquiry / inquiry they can see (no-op for other roles).
  if (!(await parentInScope(await venueScopeFor(u), input))) {
    return { success: false, error: "A lead or enquiry is required." };
  }
  const body = (input.body ?? "").trim();
  if (!body) return { success: false, error: "Note can't be empty." };
  const kind = input.kind === "CALL" ? "CALL" : "NOTE";
  // A call must say what happened. There is no default: "Connected" used to be
  // pre-selected, so every unanswered call was recorded as a conversation.
  if (kind === "CALL" && !isCallOutcome(input.callOutcome)) {
    return { success: false, error: "Pick what happened on the call." };
  }
  const callOutcome = kind === "CALL" ? input.callOutcome! : null;

  const n = await prisma.crmNote.create({
    data: {
      kind, body: body.slice(0, 5000), callOutcome,
      leadId: input.leadId ?? null, inquiryId: input.inquiryId ?? null, contactId: input.contactId ?? null,
      authorId: u.id,
    },
    select: { id: true },
  });
  // A logged note or call IS the engagement — including a call nobody
  // answered: the attempt is real work and must show on the timeline and clear
  // "Never contacted". Bump the lead's roll-up now so the rep sees their own
  // action reflected immediately; the nightly reconcile is the authority and
  // will correct this if anything here is off.
  await touchLead(input.leadId, kind, {
    id: u.id,
    name: u.name,
  });

  // Only a call that actually REACHED the customer (Connected / Needs
  // follow-up) is a first response: it stops the speed-to-lead SLA clock and
  // earns the "Lead contacted" points. No answer / Busy are saved and counted
  // as a touch above, but the clock keeps running — ringing an unanswered
  // phone is not responding to the customer. An internal NOTE does neither:
  // letting typing stop the SLA would reduce speed-to-lead to "did someone
  // write something". (Rule and outcome list: src/lib/crm/call-outcome.ts.)
  if (kind === "CALL" && callOutcomeReachedCustomer(callOutcome)) {
    await recordFirstContact(input.leadId, u.id);
  }

  revalidateScope({ leadId: input.leadId, contactId: input.contactId });
  return { success: true, data: { id: n.id } };
}

export async function editCrmNote(id: string, input: { body: string; callOutcome?: string | null }): Promise<Result<{ id: string }>> {
  const u = await requireUser();
  if (!u) return { success: false, error: "Unauthorized" };
  const note = await prisma.crmNote.findUnique({ where: { id }, select: { authorId: true, leadId: true, contactId: true } });
  if (!note) return { success: false, error: "Note not found." };
  if (note.leadId) return { success: false, error: LEAD_NOTE_FIXED };
  const isAdmin = u.role === "ADMIN" || u.role === "SUPER_ADMIN";
  if (note.authorId !== u.id && !isAdmin) return { success: false, error: "You can only edit your own notes." };
  const body = (input.body ?? "").trim();
  if (!body) return { success: false, error: "Note can't be empty." };
  // Editing never re-runs the first-contact side effects (SLA clock, points);
  // it only fixes the record. An outcome, when sent, must still be a real one.
  if (input.callOutcome != null && !isCallOutcome(input.callOutcome)) {
    return { success: false, error: "Pick what happened on the call." };
  }
  await prisma.crmNote.update({ where: { id }, data: { body: body.slice(0, 5000), callOutcome: input.callOutcome ?? undefined, editedAt: new Date() } });
  revalidateScope(note);
  return { success: true, data: { id } };
}

export async function deleteCrmNote(id: string): Promise<Result<{ deleted: true }>> {
  const u = await requireUser();
  if (!u) return { success: false, error: "Unauthorized" };
  const note = await prisma.crmNote.findUnique({ where: { id }, select: { authorId: true, leadId: true, contactId: true } });
  if (!note) return { success: false, error: "Note not found." };
  if (note.leadId) return { success: false, error: LEAD_NOTE_FIXED };
  const isAdmin = u.role === "ADMIN" || u.role === "SUPER_ADMIN";
  if (note.authorId !== u.id && !isAdmin) return { success: false, error: "You can only delete your own notes." };
  await prisma.crmNote.delete({ where: { id } });
  revalidateScope(note);
  return { success: true, data: { deleted: true } };
}
