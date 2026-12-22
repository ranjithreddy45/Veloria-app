"use server";

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/utils";
import { revalidatePath } from "next/cache";
import { acqCan, acqHasAnyAccess } from "@/lib/acq/rbac";
import { sendEmail } from "@/lib/email";
import { after } from "next/server";
import { sendWhatsApp } from "@/lib/integrations/whatsapp";
import { notify } from "@/lib/notify";
import { sendForSignature } from "@/lib/acq/esign";
import { bdShareTokenExpiry, generateBdShareToken } from "@/lib/acq/pdf-access";
import { isSafeReceiptUrl, isSafeReceiptDataUrl } from "@/lib/sales/receipt";
import { transitionAcqDeal } from "@/actions/acq-deal.actions";
import { z } from "zod";

type Result<T> = { success: true; data: T } | { success: false; error: string };

// Escape owner-controlled fields before embedding in outbound HTML email/WhatsApp.
function esc(s: string | null | undefined): string {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
}

async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) return null;
  return session.user as { id: string; role?: string };
}

async function logActivity(
  contractId: string,
  actorId: string,
  type: string,
  detail?: string
) {
  await prisma.acqContractActivity.create({
    data: { contractId, actorId, type, detail: detail ?? null },
  });
}

// ------------------------------------------------------------
// List + dashboard stats
// ------------------------------------------------------------
export async function getAcqContracts(): Promise<Result<unknown[]>> {
  const user = await requireUser();
  if (!user || !acqHasAnyAccess(user.role)) return { success: false, error: "Unauthorized" };
  const rows = await prisma.acqContract.findMany({
    where: { deletedAt: null },
    orderBy: { updatedAt: "desc" },
    take: 500,
  });
  return { success: true, data: serialize(rows) as unknown[] };
}

export interface ContractStats {
  byStatus: Record<string, number>;
  upcomingValue: number; // not-yet-active (draft/approved/negotiated/signed)
  activeValue: number;
  terminatedGainLoss: number;
  upcomingSignings: { id: string; title: string; signByDate: string }[];
  activityByType: Record<string, number>;
}

export async function getAcqContractStats(): Promise<Result<ContractStats>> {
  const user = await requireUser();
  if (!user || !acqHasAnyAccess(user.role)) return { success: false, error: "Unauthorized" };

  const contracts = await prisma.acqContract.findMany({
    where: { deletedAt: null },
    select: {
      id: true, title: true, status: true, contractValue: true,
      terminationGainLoss: true, signByDate: true,
    },
  });

  const byStatus: Record<string, number> = {};
  let upcomingValue = 0;
  let activeValue = 0;
  let terminatedGainLoss = 0;
  const upcomingSignings: ContractStats["upcomingSignings"] = [];

  for (const c of contracts) {
    byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;
    const val = c.contractValue ? Number(c.contractValue) : 0;
    if (c.status === "ACTIVE") activeValue += val;
    else if (c.status !== "TERMINATED") upcomingValue += val;
    if (c.status === "TERMINATED") terminatedGainLoss += c.terminationGainLoss ? Number(c.terminationGainLoss) : 0;
    if (c.signByDate && c.status !== "ACTIVE" && c.status !== "TERMINATED") {
      upcomingSignings.push({ id: c.id, title: c.title, signByDate: c.signByDate.toISOString() });
    }
  }
  upcomingSignings.sort((a, b) => a.signByDate.localeCompare(b.signByDate));

  // Activity by type over the last 90 days.
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  const acts = await prisma.acqContractActivity.groupBy({
    by: ["type"],
    where: { createdAt: { gte: since } },
    _count: { _all: true },
  });
  const activityByType: Record<string, number> = {};
  for (const a of acts) activityByType[a.type] = a._count._all;

  return {
    success: true,
    data: { byStatus, upcomingValue, activeValue, terminatedGainLoss, upcomingSignings, activityByType },
  };
}

export async function getAcqContract(id: string): Promise<Result<unknown>> {
  const user = await requireUser();
  if (!user || !acqHasAnyAccess(user.role)) return { success: false, error: "Unauthorized" };
  const c = await prisma.acqContract.findFirst({
    where: { id, deletedAt: null },
    include: {
      documents: { orderBy: { createdAt: "desc" } },
      activities: { orderBy: { createdAt: "desc" }, take: 100 },
      versions: { orderBy: { version: "desc" }, take: 50 },
    },
  });
  if (!c) return { success: false, error: "Contract not found" };
  // Resolve actor names for the activity feed.
  const actorIds = Array.from(new Set(c.activities.map((a) => a.actorId)));
  const actors = await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } });
  const nameById = new Map(actors.map((a) => [a.id, a.name]));
  const withNames = {
    ...c,
    activities: c.activities.map((a) => ({ ...a, actorName: nameById.get(a.actorId) ?? null })),
  };
  return { success: true, data: serialize(withNames) };
}

// ------------------------------------------------------------
// Create — from an agreed deal (auto-populate) OR a manual form
// ------------------------------------------------------------
const createSchema = z.object({
  dealId: z.string().optional(),
  title: z.string().min(1).max(200).optional(),
  ownerName: z.string().max(200).optional(),
  ownerEmail: z.string().email().optional().or(z.literal("")),
  ownerPhone: z.string().max(20).optional(),
  propertyName: z.string().max(200).optional(),
  contractValue: z.number().nonnegative().optional(),
  signByDate: z.string().optional(),
  body: z.string().max(20000).optional(),
});
export type AcqContractCreateInput = z.infer<typeof createSchema>;
// Plain labels so a refused create names the field to fix.
const CREATE_FIELD_LABELS: Record<string, string> = {
  title: "title",
  ownerName: "owner name",
  ownerEmail: "owner email",
  ownerPhone: "owner phone",
  propertyName: "property name",
  contractValue: "contract value",
  signByDate: "sign-by date",
  body: "contract text",
};

export async function createAcqContract(
  input: AcqContractCreateInput
): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "lead:write")) return { success: false, error: "Unauthorized" };
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    const label = CREATE_FIELD_LABELS[field];
    return { success: false, error: label ? `Check the ${label} — it isn't valid.` : "Validation failed" };
  }
  const d = parsed.data;

  // Auto-populate from the deal when create-from-deal.
  let dealDefaults: Record<string, unknown> = {};
  if (d.dealId) {
    const deal = await prisma.acqDeal.findFirst({ where: { id: d.dealId, deletedAt: null } });
    if (!deal) return { success: false, error: "Source deal not found" };
    dealDefaults = {
      ownerName: deal.ownerName,
      propertyName: deal.propertyName,
      model: deal.model,
      baseFeePct: deal.baseFeePct,
      incentivePct: deal.incentivePct,
      termYears: deal.termYears,
      contractValue: deal.projectedFeeValue,
      bdExecutiveId: deal.bdExecutiveId,
    };
  }

  const ownerName = d.ownerName || (dealDefaults.ownerName as string) || "Owner";
  const propertyName = d.propertyName || (dealDefaults.propertyName as string) || "Property";

  // Sequential contract number: VG-CON-YYYY-NNN (year-scoped count). Two
  // concurrent creates can compute the same count+1, so allocate inside a retry
  // loop that catches a P2002 unique violation and re-allocates with the
  // incremented suffix — mirroring the booking/quote number pattern.
  //
  // NOTE: AcqContract.contractNumber is NOT @unique in the schema (and per the
  // task we don't add the constraint). Without it P2002 can't fire, so the loop
  // re-queries the live count each attempt and bumps the suffix by the attempt
  // index — this shrinks the duplicate window but cannot fully guarantee
  // uniqueness under true concurrency; a @unique index would be required for
  // that. The P2002 catch is kept so the retry resolves correctly if the column
  // is later made unique.
  const year = new Date().getFullYear();
  const yearStart = new Date(year, 0, 1);

  let contract: { id: string } | null = null;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 5 && !contract; attempt++) {
    const countThisYear = await prisma.acqContract.count({ where: { createdAt: { gte: yearStart } } });
    const contractNumber = `VG-CON-${year}-${String(countThisYear + 1 + attempt).padStart(3, "0")}`;
    try {
      contract = await prisma.acqContract.create({
        data: {
          contractNumber,
          title: d.title || `Management Agreement — ${propertyName}`,
          dealId: d.dealId || null,
          ownerName,
          ownerEmail: d.ownerEmail || null,
          ownerPhone: d.ownerPhone || null,
          propertyName,
          model: (dealDefaults.model as string) ?? null,
          baseFeePct: (dealDefaults.baseFeePct as never) ?? null,
          incentivePct: (dealDefaults.incentivePct as never) ?? null,
          termYears: (dealDefaults.termYears as number) ?? null,
          contractValue:
            d.contractValue != null ? d.contractValue : ((dealDefaults.contractValue as never) ?? null),
          body: d.body || null,
          signByDate: d.signByDate ? new Date(d.signByDate) : null,
          bdExecutiveId: (dealDefaults.bdExecutiveId as string) || user.id,
          createdById: user.id,
          phase: "AUTHORING",
          status: "DRAFT",
        },
        select: { id: true },
      });
    } catch (e) {
      lastErr = e;
      // Only retry on a unique violation (fires once contractNumber is @unique);
      // anything else is a real error and should propagate.
      if ((e as { code?: string }).code !== "P2002") throw e;
    }
  }
  if (!contract) throw lastErr ?? new Error("Could not allocate a contract number");
  await logActivity(contract.id, user.id, "AUTHORED", "Contract created");
  revalidatePath("/bd/contracts");
  return { success: true, data: { id: contract.id } };
}

export async function updateAcqContract(
  id: string,
  patch: Partial<{ title: string; ownerEmail: string; ownerPhone: string; contractValue: number | null; signByDate: string | null; body: string }>
): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "lead:write")) return { success: false, error: "Unauthorized" };
  const c = await prisma.acqContract.findFirst({ where: { id, deletedAt: null } });
  if (!c) return { success: false, error: "Contract not found" };
  const data: Record<string, unknown> = {};
  if (patch.title !== undefined) data.title = patch.title;
  if (patch.ownerEmail !== undefined) data.ownerEmail = patch.ownerEmail || null;
  if (patch.ownerPhone !== undefined) data.ownerPhone = patch.ownerPhone || null;
  if (patch.contractValue !== undefined) data.contractValue = patch.contractValue;
  if (patch.signByDate !== undefined) data.signByDate = patch.signByDate ? new Date(patch.signByDate) : null;
  if (patch.body !== undefined) data.body = patch.body || null;
  await prisma.acqContract.update({ where: { id }, data });

  // Snapshot the body as a new version whenever it changes (version history).
  if (patch.body !== undefined && (patch.body ?? "").trim() && patch.body !== c.body) {
    const count = await prisma.acqContractVersion.count({ where: { contractId: id } });
    await prisma.acqContractVersion.create({
      data: { contractId: id, version: count + 1, body: patch.body, createdById: user.id },
    });
  }
  revalidatePath(`/bd/contracts/${id}`);
  return { success: true, data: { id } };
}

export async function restoreAcqContractVersion(
  contractId: string,
  versionId: string
): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "lead:write")) return { success: false, error: "Unauthorized" };
  const v = await prisma.acqContractVersion.findFirst({ where: { id: versionId, contractId } });
  if (!v) return { success: false, error: "Version not found" };
  // Restoring writes the old body back, which itself snapshots as a new version.
  await prisma.acqContract.update({ where: { id: contractId }, data: { body: v.body } });
  const count = await prisma.acqContractVersion.count({ where: { contractId } });
  await prisma.acqContractVersion.create({
    data: { contractId, version: count + 1, body: v.body, createdById: user.id },
  });
  await logActivity(contractId, user.id, "NOTE", `Restored version ${v.version}`);
  revalidatePath(`/bd/contracts/${contractId}`);
  return { success: true, data: { id: contractId } };
}

// ------------------------------------------------------------
// Lifecycle — phase + status moves (with activity log)
// ------------------------------------------------------------
// Ordered lifecycle. Forward progression must go one step at a time and clear
// the same governance gates as the dedicated lifecycle actions — the free-form
// "Move phase" control must NOT let a draft jump straight to Execution and
// retroactively green-check Approval/Negotiation (audit O-3).
const CONTRACT_PHASE_ORDER = ["AUTHORING", "APPROVAL", "NEGOTIATION", "EXECUTION", "POST_EXECUTION"] as const;
type ContractPhase = (typeof CONTRACT_PHASE_ORDER)[number];

export async function setAcqContractPhase(
  id: string,
  phase: ContractPhase
): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "deal:transition")) return { success: false, error: "Unauthorized" };
  const c = await prisma.acqContract.findFirst({ where: { id, deletedAt: null } });
  if (!c) return { success: false, error: "Contract not found" };

  const from = CONTRACT_PHASE_ORDER.indexOf(c.phase as ContractPhase);
  const to = CONTRACT_PHASE_ORDER.indexOf(phase);
  if (to < 0) return { success: false, error: "Invalid phase." };
  if (to === from) return { success: true, data: { id } }; // no-op

  if (to < from) {
    // Backward moves are corrections — restricted to a BD Head / manager.
    if (!acqCan(user.role, "bdhead:approve")) {
      return { success: false, error: "Only a BD Head / manager can roll a contract back to an earlier phase." };
    }
  } else {
    // No skipping: one step forward at a time, via the lifecycle gates.
    if (to - from > 1) {
      return { success: false, error: "Phases can't be skipped — move it forward one step at a time (Submit → Approve → Send → Sign)." };
    }
    // A contract can't reach owner-facing negotiation or execution until a BD
    // Head has approved it (which is also where the below-floor sign-off lives).
    if ((phase === "NEGOTIATION" || phase === "EXECUTION") && c.status !== "APPROVED" && c.status !== "NEGOTIATED") {
      return { success: false, error: "The contract must be approved by a BD Head before it can move to that phase." };
    }
    if (phase === "POST_EXECUTION" && c.status !== "SIGNED") {
      return { success: false, error: "Mark the contract signed before moving it to post-execution." };
    }
  }

  await prisma.acqContract.update({ where: { id }, data: { phase } });
  await logActivity(id, user.id, "PHASE_CHANGE", `Phase → ${phase}`);
  revalidatePath(`/bd/contracts/${id}`);
  revalidatePath("/bd/contracts");
  return { success: true, data: { id } };
}

async function notifyManagers(title: string, message: string, actionUrl: string, alsoUserId?: string) {
  const recipients = await prisma.user.findMany({
    where: { isActive: true, OR: [{ role: { in: ["SUPER_ADMIN", "ADMIN", "BD_HEAD"] } }, ...(alsoUserId ? [{ id: alsoUserId }] : [])] },
    select: { id: true },
  });
  for (const r of recipients) notify({ userId: r.id, type: "SYSTEM", title, message, actionUrl });
}

// Submit a draft for manager approval (routes it to BD Heads).
export async function submitContractForApproval(id: string): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "lead:write")) return { success: false, error: "Unauthorized" };
  const c = await prisma.acqContract.findFirst({ where: { id, deletedAt: null } });
  if (!c) return { success: false, error: "Contract not found" };
  if (c.status !== "DRAFT") return { success: false, error: "Only a draft can be submitted for approval." };
  await prisma.acqContract.update({ where: { id }, data: { phase: "APPROVAL" } });
  await logActivity(id, user.id, "NOTE", "Submitted for approval");
  await notifyManagers("Contract awaiting approval", `${c.propertyName} — ${c.title}`, `/bd/contracts/${id}`);
  revalidatePath(`/bd/contracts/${id}`);
  return { success: true, data: { id } };
}

// Reject — sends it back to authoring with a reason; notifies the author.
export async function rejectAcqContract(id: string, reason: string): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "bdhead:approve")) {
    return { success: false, error: "Only a BD Head / manager can reject a contract." };
  }
  if (!reason.trim()) return { success: false, error: "A reason is required." };
  const c = await prisma.acqContract.findFirst({ where: { id, deletedAt: null } });
  if (!c) return { success: false, error: "Contract not found" };
  // State-machine guard: only a draft awaiting approval can be rejected/reverted.
  // Server actions are directly invocable, so UI gating isn't enough — without this,
  // a SIGNED/ACTIVE/TERMINATED contract could be silently rolled back to DRAFT.
  if (c.status !== "DRAFT" || c.phase !== "APPROVAL") {
    return { success: false, error: "Only a contract awaiting approval can be rejected." };
  }
  await prisma.acqContract.update({ where: { id }, data: { status: "DRAFT", phase: "AUTHORING" } });
  await logActivity(id, user.id, "NOTE", `Rejected: ${reason.trim()}`);
  notify({ userId: c.createdById, type: "SYSTEM", title: "Contract changes requested", message: `${c.propertyName}: ${reason.trim().slice(0, 120)}`, actionUrl: `/bd/contracts/${id}` });
  revalidatePath(`/bd/contracts/${id}`);
  return { success: true, data: { id } };
}

// Send the approved contract document to the owner (email and/or WhatsApp).
export async function sendAcqContractToOwner(
  id: string,
  channel: "EMAIL" | "WHATSAPP"
): Promise<Result<{ sent: boolean }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "deal:transition")) return { success: false, error: "Unauthorized" };
  const c = await prisma.acqContract.findFirst({ where: { id, deletedAt: null } });
  if (!c) return { success: false, error: "Contract not found" };
  if (c.status !== "APPROVED" && c.status !== "NEGOTIATED")
    return { success: false, error: "A contract can only be sent to the owner while it is approved or under negotiation." };

  // The owner has no login, so the agreement opens for them ONLY through an
  // unguessable, expiring token bound to this one contract (src/lib/acq/pdf-access.ts).
  // Re-sending reuses the token and pushes the expiry out, so the link in an
  // earlier email or WhatsApp message goes on working. Stored BEFORE the send,
  // so the owner never receives a link the database doesn't honour yet.
  const shareToken = c.shareToken ?? generateBdShareToken();
  await prisma.acqContract.update({
    where: { id },
    data: { shareToken, shareTokenExpiresAt: bdShareTokenExpiry(new Date()) },
  });

  const base = process.env.NEXT_PUBLIC_APP_URL || "https://app.theveloriagrand.com";
  const link = `${base}/api/bd/contracts/${id}/pdf?token=${encodeURIComponent(shareToken)}`;
  let sent = false;

  if (channel === "EMAIL") {
    if (!c.ownerEmail) return { success: false, error: "No owner email on file." };
    const r = await sendEmail({
      to: c.ownerEmail,
      subject: `Your Veloria Grand agreement — ${c.propertyName}`,
      html: `<p>Dear ${esc(c.ownerName)},</p><p>Please find your management agreement for <strong>${esc(c.propertyName)}</strong> here:</p><p><a href="${link}">View / download the agreement</a></p><p>Kindly review and let us know if you have any questions.</p><p>— Team Veloria Grand</p>`,
    });
    sent = !!r.success;
  } else {
    if (!c.ownerPhone) return { success: false, error: "No owner phone on file." };
    const r = await sendWhatsApp({
      to: c.ownerPhone,
      message: `Hi ${c.ownerName}, your Veloria Grand management agreement for ${c.propertyName} is ready: ${link}`,
    });
    sent = !!r.success;
  }

  // A failed send must NOT advance the contract — NEGOTIATED is what unlocks
  // markSigned, and it has to mean the owner actually received the document.
  if (!sent) {
    await logActivity(id, user.id, "NOTE", `Send to owner via ${channel.toLowerCase()} FAILED`);
    revalidatePath(`/bd/contracts/${id}`);
    return {
      success: false,
      error:
        channel === "EMAIL"
          ? "The email could not be sent — check the owner's email address and the email settings, then try again."
          : "The WhatsApp message could not be sent — check the owner's number and the WhatsApp settings, then try again.",
    };
  }
  await logActivity(id, user.id, "SENT_FOR_SIGN", `Sent to owner via ${channel.toLowerCase()}`);
  // Move into the NEGOTIATED status (not just the phase) so the negotiation state
  // and signing-reminder filters work, and markSigned isn't reachable straight
  // after approve without an actual send to the owner.
  await prisma.acqContract.update({ where: { id }, data: { status: "NEGOTIATED", phase: "NEGOTIATION" } });
  revalidatePath(`/bd/contracts/${id}`);
  return { success: true, data: { sent } };
}

// Approval — BD Head/manager approves before it goes to the owner.
export async function approveAcqContract(id: string): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "bdhead:approve")) {
    return { success: false, error: "Only a BD Head / manager can approve a contract." };
  }
  const c = await prisma.acqContract.findFirst({ where: { id, deletedAt: null } });
  if (!c) return { success: false, error: "Contract not found" };
  // Only a draft can be approved — never re-approve a signed/active/terminated
  // (or already-negotiated) contract, which would downgrade its status/phase.
  if (c.status !== "DRAFT") {
    return { success: false, error: "Only a draft contract can be approved." };
  }
  // Segregation of duties (maker-checker): the author can't approve their own
  // contract — a different BD Head must, except SUPER_ADMIN (mirrors approveAcqDeal
  // and procurement's approvePR).
  if (c.createdById === user.id && user.role !== "SUPER_ADMIN") {
    return { success: false, error: "A different BD Head must approve a contract you authored." };
  }
  await prisma.acqContract.update({
    where: { id },
    data: { status: "APPROVED", phase: "APPROVAL", approvedById: user.id, approvedAt: new Date() },
  });
  await logActivity(id, user.id, "APPROVED", "Approved by manager");
  revalidatePath(`/bd/contracts/${id}`);
  return { success: true, data: { id } };
}

// Send for e-signature — must be approved first.
export async function sendAcqContractForEsign(id: string): Promise<Result<{ configured: boolean }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "deal:transition")) return { success: false, error: "Unauthorized" };
  const c = await prisma.acqContract.findFirst({ where: { id, deletedAt: null } });
  if (!c) return { success: false, error: "Contract not found" };
  if (c.status !== "APPROVED" && c.status !== "NEGOTIATED")
    return { success: false, error: "A contract can only be sent for signature while it is approved or under negotiation." };

  const doc = await prisma.acqContractDocument.findFirst({ where: { contractId: id }, orderBy: { createdAt: "desc" } });
  const res = await sendForSignature({
    contractId: id,
    title: c.title,
    signerName: c.ownerName,
    signerEmail: c.ownerEmail,
    signerPhone: c.ownerPhone,
    documentUrl: doc?.url ?? null,
  });

  await prisma.acqContract.update({
    where: { id },
    data: {
      phase: "EXECUTION",
      esignProvider: res.provider ?? null,
      esignRequestId: res.requestId ?? null,
      esignStatus: res.success ? "SENT" : null,
    },
  });
  await logActivity(
    id, user.id, "SENT_FOR_SIGN",
    res.success
      ? `Sent via ${res.provider}`
      : res.configured
        ? `E-sign provider ${res.provider} not fully set up — sign manually`
        : "Pending e-sign setup (manual signing)",
  );
  revalidatePath(`/bd/contracts/${id}`);
  // If not configured, surface the hint but don't fail the flow.
  if (!res.configured) return { success: true, data: { configured: false } };
  return { success: true, data: { configured: true } };
}

// Mark signed (manual upload OR e-sign callback) → notify stakeholders.
export async function markAcqContractSignedCLM(id: string): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "deal:transition")) return { success: false, error: "Unauthorized" };
  const c = await prisma.acqContract.findFirst({ where: { id, deletedAt: null } });
  if (!c) return { success: false, error: "Contract not found" };
  // Must be sent to the owner first (APPROVED → NEGOTIATED via sendAcqContractToOwner).
  // Can't jump straight from APPROVED/DRAFT to SIGNED and skip owner-send.
  if (c.status !== "NEGOTIATED")
    return { success: false, error: "Send the contract to the owner before marking it signed." };
  // Require signature evidence (P-5): either the e-sign provider reports SIGNED,
  // or an executed document has been attached. Don't mark signed on nothing.
  if (c.esignStatus !== "SIGNED") {
    const docCount = await prisma.acqContractDocument.count({ where: { contractId: id } });
    if (docCount === 0) {
      return { success: false, error: "Attach the executed agreement (or complete e-sign) before marking the contract signed." };
    }
  }
  await prisma.acqContract.update({
    where: { id },
    data: { status: "SIGNED", phase: "POST_EXECUTION", signedAt: new Date(), esignStatus: "SIGNED" },
  });
  await logActivity(id, user.id, "SIGNED", "Contract signed");

  // Post-signing notifications: owner + BD Head + manager + management.
  await postSigningNotify(c.id, c.title, c.propertyName, c.ownerEmail, c.bdExecutiveId);
  revalidatePath(`/bd/contracts/${id}`);
  return { success: true, data: { id } };
}

async function postSigningNotify(
  contractId: string,
  title: string,
  propertyName: string,
  ownerEmail: string | null,
  bdExecutiveId: string
) {
  try {
    const internal = await prisma.user.findMany({
      where: {
        isActive: true,
        OR: [{ role: { in: ["SUPER_ADMIN", "ADMIN", "BD_HEAD"] } }, { id: bdExecutiveId }],
      },
      select: { id: true, email: true },
    });
    const subject = `Contract signed — ${propertyName}`;
    const html = `<p>The contract <strong>${esc(title)}</strong> for <strong>${esc(propertyName)}</strong> has been signed.</p>`;
    for (const u of internal) {
      notify({ userId: u.id, type: "SYSTEM", title: "Contract signed", message: `${propertyName} — ${title}`, actionUrl: `/bd/contracts/${contractId}` });
      if (u.email) sendEmail({ to: u.email, subject, html }).catch(() => {});
    }
    if (ownerEmail) {
      // after() so the welcome email survives a serverless freeze.
      after(() =>
        sendEmail({
          to: ownerEmail,
          subject: `Welcome to Veloria Grand — ${propertyName}`,
          html: `<p>Thank you! Your management agreement for <strong>${esc(propertyName)}</strong> is now signed. Our team will be in touch with next steps.</p>`,
        }).catch(() => {})
      );
    }

    // A signed contract means a property was acquired — alert the downstream
    // delivery teams (Design / Projects / Sales / Operations) so they can begin
    // their handoff (intro meeting, onboarding, etc.). Additive to the above.
    const teams = await prisma.user.findMany({
      where: {
        isActive: true,
        role: {
          in: [
            "DESIGN_EXEC", "DESIGN_HEAD",
            "PROJECTS_EXEC", "PROJECTS_HEAD",
            "SALES_EXEC", "SALES_HEAD",
            "OPERATIONS",
          ],
        },
      },
      select: { id: true, role: true },
    });
    for (const u of teams) {
      notify({
        userId: u.id,
        type: "SYSTEM",
        title: "New property acquired",
        message: `${propertyName} has been signed — a cross-team handoff is now possible.`,
        // Only link roles that can actually open a BD contract (Projects /
        // Operations). Design and Sales have no BD-CRM access, so a link would
        // only ever 404 / bounce to not-authorized for them.
        actionUrl: acqHasAnyAccess(u.role) ? `/bd/contracts/${contractId}` : undefined,
      });
    }
  } catch (e) {
    console.error("[postSigningNotify] error:", e);
  }
}

// ------------------------------------------------------------
// Item 14 — signing mode: DIGITAL or MANUAL
// ------------------------------------------------------------
// DIGITAL keeps the existing e-sign route (sendAcqContractForEsign →
// esignProvider/esignRequestId/esignStatus) completely untouched. MANUAL means
// the agreement was printed and signed offline: the scan is uploaded here, and
// THAT upload is what marks the contract signed, wins the deal and provisions
// the hall.
const SIGNING_MODES = ["DIGITAL", "MANUAL"] as const;

export async function setAcqContractSigningMode(
  id: string,
  mode: "DIGITAL" | "MANUAL"
): Promise<Result<{ signingMode: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "lead:write")) return { success: false, error: "Unauthorized" };
  if (!SIGNING_MODES.includes(mode)) return { success: false, error: "Invalid signing mode." };

  const c = await prisma.acqContract.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, status: true, signingMode: true },
  });
  if (!c) return { success: false, error: "Contract not found" };
  if (c.signingMode === mode) return { success: true, data: { signingMode: mode } }; // no-op
  // Once executed, how it was signed is a matter of record — don't let it be
  // rewritten after the fact.
  if (c.status === "SIGNED" || c.status === "ACTIVE" || c.status === "TERMINATED") {
    return { success: false, error: "The signing method can't be changed after the contract is signed." };
  }

  await prisma.acqContract.update({ where: { id }, data: { signingMode: mode } });
  await logActivity(id, user.id, "NOTE", `Signing method set to ${mode === "MANUAL" ? "manual (offline)" : "digital (e-sign)"}`);
  revalidatePath(`/bd/contracts/${id}`);
  return { success: true, data: { signingMode: mode } };
}

/**
 * MANUAL signing: upload the physically signed agreement. On success this
 *   1. stores the scan (also as an AcqContractDocument so it shows in Documents),
 *   2. stamps signedContractUrl / signedUploadedById / signedUploadedAt + signedAt,
 *   3. moves the contract to its signed phase/status through the EXISTING
 *      lifecycle helper markAcqContractSignedCLM (no new states invented), and
 *   4. wins the source deal, which provisions the property/hall via the shared
 *      conversion bridge (ensureDealProperty, reached through transitionAcqDeal).
 *
 * Fully idempotent: re-uploading replaces the scan but never signs twice and
 * never creates a second property/venue.
 */
export async function uploadSignedAcqContract(
  id: string,
  input: { url: string; fileName?: string; mimeType?: string }
): Promise<Result<{ signed: boolean; dealWon: boolean; propertyId: string | null; note: string | null }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "deal:transition")) return { success: false, error: "Unauthorized" };

  const url = (input.url ?? "").trim();
  if (!url) return { success: false, error: "Upload the signed agreement first." };
  if (url.length > 9_000_000) {
    return { success: false, error: "File is too large — please upload a smaller scan (max ~9 MB)." };
  }
  // A scanned, wet-signed contract is almost always a PDF, so validate with
  // isSafeReceiptDataUrl (base64 image OR application/pdf). Deliberately NOT
  // requiring a `data:image/` prefix — that would reject every real scan.
  if (!isSafeReceiptDataUrl(url)) {
    return { success: false, error: "Upload the signed agreement as a PDF or image file." };
  }

  const c = await prisma.acqContract.findFirst({ where: { id, deletedAt: null } });
  if (!c) return { success: false, error: "Contract not found" };
  if (c.status === "TERMINATED") {
    return { success: false, error: "This contract is terminated." };
  }
  const alreadySigned = c.status === "SIGNED" || c.status === "ACTIVE";
  // Same precondition the lifecycle already enforces — checked BEFORE any write
  // so a rejected upload leaves nothing half-persisted.
  if (!alreadySigned && c.status !== "NEGOTIATED") {
    return { success: false, error: "Send the contract to the owner before uploading the signed copy." };
  }

  await prisma.$transaction(async (tx) => {
    await tx.acqContract.update({
      where: { id },
      data: {
        signingMode: "MANUAL",
        signedContractUrl: url,
        signedUploadedById: user.id,
        signedUploadedAt: new Date(),
      },
    });
    // Mirror it into Documents so it appears with the rest of the paperwork —
    // and so markAcqContractSignedCLM's "signature evidence" check passes.
    await tx.acqContractDocument.create({
      data: {
        contractId: id,
        url,
        label: input.fileName || "Signed agreement",
        fileName: input.fileName || null,
        mimeType: input.mimeType || null,
        uploadedById: user.id,
      },
    });
  });
  await logActivity(id, user.id, "SIGNED", alreadySigned ? "Signed copy replaced" : "Signed copy uploaded (manual signing)");

  // (3) Signed phase/status via the module's existing lifecycle action.
  if (!alreadySigned) {
    const signed = await markAcqContractSignedCLM(id);
    if (!signed.success) {
      // The scan is stored; surface why the status move was refused.
      revalidatePath(`/bd/contracts/${id}`);
      return { success: false, error: signed.error };
    }
  }

  // (4) Win the deal + provision the hall (idempotent).
  const win = await winDealFromSignedContract(c.dealId, id, user.id);
  revalidatePath(`/bd/contracts/${id}`);
  revalidatePath("/bd/contracts");
  return {
    success: true,
    data: { signed: true, dealWon: win.won, propertyId: win.propertyId, note: win.note },
  };
}

/** Remove the uploaded scan (mis-scan / wrong file). Does NOT un-sign the
 *  contract or un-win the deal — those are governed moves of their own. */
export async function removeSignedAcqContract(id: string): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "deal:transition")) return { success: false, error: "Unauthorized" };
  const c = await prisma.acqContract.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
  if (!c) return { success: false, error: "Contract not found" };
  await prisma.acqContract.update({
    where: { id },
    data: { signedContractUrl: null, signedUploadedById: null, signedUploadedAt: null },
  });
  await logActivity(id, user.id, "NOTE", "Signed copy removed");
  revalidatePath(`/bd/contracts/${id}`);
  return { success: true, data: { id } };
}

/**
 * Drive the source deal to WON so the hall gets provisioned, reusing the
 * module's own guarded state machine (transitionAcqDeal) — which is the single
 * place that calls the shared conversion bridge ensureDealProperty(). We do NOT
 * write a second provisioning path here.
 *
 * The state machine legitimately requires CONTRACT_SENT → SIGNED → WON and, at
 * SIGNED, evidence that an executed agreement exists (contractStatus SIGNED +
 * an AGREEMENT attachment). A manually uploaded, signed contract IS that
 * evidence, so it is recorded on the deal first — then the guarded transitions
 * run, and every other Won gate (agreed commercials, large-deal sign-off) still
 * applies and will refuse honestly rather than being bypassed.
 *
 * Idempotent at every step: an already-WON deal short-circuits, the AGREEMENT
 * attachment is only created when missing, and ensureDealProperty reuses an
 * existing property/onboarding project/hall owner.
 */
async function winDealFromSignedContract(
  dealId: string | null,
  contractId: string,
  actorId: string
): Promise<{ won: boolean; propertyId: string | null; note: string | null }> {
  if (!dealId) {
    return { won: false, propertyId: null, note: "This contract isn't linked to a BD deal, so no hall was created." };
  }

  const deal = await prisma.acqDeal.findFirst({
    where: { id: dealId, deletedAt: null },
    select: { id: true, stage: true, contractStatus: true },
  });
  if (!deal) return { won: false, propertyId: null, note: "The source deal no longer exists." };

  // Idempotency: already won — just report the existing property.
  if (deal.stage === "WON") {
    const existing = await prisma.acqProperty.findUnique({ where: { dealId }, select: { id: true } });
    return { won: true, propertyId: existing?.id ?? null, note: null };
  }

  // Record the executed-agreement evidence the SIGNED gate asks for.
  const signedUrl = `/api/bd/contracts/${contractId}/pdf`;
  const hasAgreement = await prisma.acqAttachment.findFirst({
    where: { dealId, kind: "AGREEMENT" },
    select: { id: true },
  });
  if (!hasAgreement) {
    await prisma.acqAttachment.create({
      data: { dealId, kind: "AGREEMENT", label: "Signed agreement (manual)", url: signedUrl, uploadedById: actorId },
    });
  }
  if (deal.contractStatus !== "SIGNED") {
    await prisma.acqDeal.update({ where: { id: dealId }, data: { contractStatus: "SIGNED" } });
  }

  // Guarded transitions. A contract can be signed in BD > Contracts while the
  // deal still sits at Negotiation (the picker offers Negotiation deals and
  // sending the contract doesn't move the deal), so step it through Contract
  // Sent first. Every Contract Sent gate (signatory, GPA, BD Head approval)
  // still applies and refuses honestly.
  let stage = deal.stage;
  if (stage === "NEGOTIATION") {
    const toSent = await transitionAcqDeal(dealId, "CONTRACT_SENT", { reason: "Signed contract uploaded" });
    if (!toSent.success) {
      return {
        won: false,
        propertyId: null,
        note: `Contract signed, but the deal couldn't be moved to Contract Sent: ${toSent.error} Fix that on the deal page, then move it to Contract Sent and Signed.`,
      };
    }
    stage = "CONTRACT_SENT";
  }

  // CONTRACT_SENT → SIGNED next when needed.
  if (stage === "CONTRACT_SENT") {
    const toSigned = await transitionAcqDeal(dealId, "SIGNED", { reason: "Signed contract uploaded" });
    if (!toSigned.success) {
      return { won: false, propertyId: null, note: `Contract signed, but the deal couldn't be moved to Signed: ${toSigned.error}` };
    }
  }

  const fresh = await prisma.acqDeal.findUnique({ where: { id: dealId }, select: { stage: true } });
  if (fresh?.stage !== "SIGNED") {
    return {
      won: false,
      propertyId: null,
      note: `Contract signed. The deal is at ${fresh?.stage ?? "an earlier stage"} — move it forward to Signed on the deal page to create the hall.`,
    };
  }

  const toWon = await transitionAcqDeal(dealId, "WON", { reason: "Signed contract uploaded" });
  if (!toWon.success) {
    return { won: false, propertyId: null, note: `Contract signed, but the deal couldn't be won: ${toWon.error}` };
  }
  // transitionAcqDeal's WON branch created (or reused) the property via
  // ensureDealProperty — read it back for the caller's deep link.
  const property = await prisma.acqProperty.findUnique({ where: { dealId }, select: { id: true } });
  revalidatePath("/bd/properties");
  return { won: true, propertyId: property?.id ?? null, note: null };
}

// Activate (start of operations) and Terminate (with gain/loss).
export async function activateAcqContract(
  id: string,
  startDate?: string,
  endDate?: string
): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "deal:transition")) return { success: false, error: "Unauthorized" };
  const c = await prisma.acqContract.findFirst({ where: { id, deletedAt: null } });
  if (!c) return { success: false, error: "Contract not found" };
  if (c.status !== "SIGNED") return { success: false, error: "Sign the contract before activating." };
  await prisma.acqContract.update({
    where: { id },
    data: { status: "ACTIVE", startDate: startDate ? new Date(startDate) : new Date(), endDate: endDate ? new Date(endDate) : null },
  });
  await logActivity(id, user.id, "ACTIVATED", "Contract activated");
  revalidatePath(`/bd/contracts/${id}`);
  return { success: true, data: { id } };
}

export async function terminateAcqContract(
  id: string,
  gainLoss: number,
  reason?: string
): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "bdhead:approve")) {
    return { success: false, error: "Only a BD Head / manager can terminate a contract." };
  }
  // Validate the numeric gain/loss before it reaches the Decimal column. A free-text
  // entry like "50,000" or "abc" coerces to NaN, which Prisma rejects when serializing
  // to Decimal — guard it here with a friendly message instead of failing the write.
  if (!Number.isFinite(gainLoss)) {
    return { success: false, error: "Enter a valid gain/loss amount." };
  }
  const c = await prisma.acqContract.findFirst({ where: { id, deletedAt: null } });
  if (!c) return { success: false, error: "Contract not found" };
  if (c.status !== "ACTIVE")
    return { success: false, error: "Only an active contract can be terminated." };
  await prisma.acqContract.update({
    where: { id },
    data: { status: "TERMINATED", terminatedAt: new Date(), terminationGainLoss: gainLoss },
  });
  await logActivity(id, user.id, "TERMINATED", reason || `Terminated (gain/loss ${gainLoss})`);
  revalidatePath(`/bd/contracts/${id}`);
  return { success: true, data: { id } };
}

// Documents + notes
export async function addAcqContractDocument(
  id: string,
  input: { url: string; label?: string; fileName?: string; mimeType?: string }
): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "lead:write")) return { success: false, error: "Unauthorized" };
  const url = (input.url ?? "").trim();
  if (!url) return { success: false, error: "URL required" };
  // Accept an uploaded image/PDF data-URL or an external https link; reject a
  // bare/unsafe string that renders as a broken in-app path (audit O-7), and cap
  // the data-URL size so an oversized upload can't bloat the row.
  if (url.length > 9_000_000) {
    return { success: false, error: "File is too large — please upload a smaller image or PDF (max ~9 MB)." };
  }
  if (!isSafeReceiptUrl(url)) {
    return { success: false, error: "Upload an image/PDF, or enter a valid https:// link." };
  }
  const doc = await prisma.acqContractDocument.create({
    data: {
      contractId: id,
      url,
      label: input.label || null,
      fileName: input.fileName || null,
      mimeType: input.mimeType || null,
      uploadedById: user.id,
    },
    select: { id: true },
  });
  await logActivity(id, user.id, "NOTE", `Document added: ${input.label ?? "file"}`);
  revalidatePath(`/bd/contracts/${id}`);
  return { success: true, data: { id: doc.id } };
}

export async function addAcqContractNote(id: string, body: string): Promise<Result<{ id: string }>> {
  const user = await requireUser();
  if (!user || !acqCan(user.role, "lead:write")) return { success: false, error: "Unauthorized" };
  if (!body.trim()) return { success: false, error: "Note required" };
  await logActivity(id, user.id, "NOTE", body.trim());
  revalidatePath(`/bd/contracts/${id}`);
  return { success: true, data: { id } };
}

// Signing reminders moved to lib/acq/contract-reminders.ts — cron-only
// internals must not be public "use server" endpoints (anyone invoking the
// action could spam every manager with duplicate SLA notifications).

// Won deals available to turn into a contract.
export type ContractableDeal = {
  id: string;
  name: string;
  propertyName: string;
  ownerName: string;
  contractValue: number | null;
  model: string | null;
  baseFeePct: number | null;
  incentivePct: number | null;
  termYears: number | null;
};

// Returns agreed deals plus the commercials the contract should inherit, so the
// create-contract form can pre-fill instead of forcing a re-key (audit O-1/O-2).
export async function getContractableDeals(): Promise<ContractableDeal[]> {
  const user = await requireUser();
  if (!user || !acqHasAnyAccess(user.role)) return [];
  const deals = await prisma.acqDeal.findMany({
    where: { deletedAt: null, stage: { in: ["SIGNED", "WON", "CONTRACT_SENT", "NEGOTIATION"] } },
    select: {
      id: true, name: true, propertyName: true, ownerName: true,
      projectedFeeValue: true, model: true, baseFeePct: true, incentivePct: true, termYears: true,
    },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });
  return deals.map((d) => ({
    id: d.id,
    name: d.name,
    propertyName: d.propertyName,
    ownerName: d.ownerName,
    contractValue: d.projectedFeeValue != null ? Number(d.projectedFeeValue) : null,
    model: d.model ?? null,
    baseFeePct: d.baseFeePct != null ? Number(d.baseFeePct) : null,
    incentivePct: d.incentivePct != null ? Number(d.incentivePct) : null,
    termYears: d.termYears ?? null,
  }));
}
