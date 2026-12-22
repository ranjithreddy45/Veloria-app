"use server";

// ============================================================
// "To decide" (release 2): the thin layer the inbox page calls. Each decision
// goes through the EXISTING action, which checks who may decide; nothing here
// widens access. Every export is async.
// ============================================================

import { revalidatePath } from "next/cache";
import { getHrOpsContext } from "@/lib/hr-ops/server/context";
import { countMyDecisions } from "@/lib/hr-ops/server/decisions";
import { decideHrTaskExtension } from "./hr-ops-task.actions";
import { decideRecApproval } from "./hr-ops-recruitment.actions";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

const refresh = () => {
  revalidatePath("/hr-ops/decide");
  revalidatePath("/hr-ops/today");
};

const cleanId = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 100 ? v : null);
const cleanReason = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 2000) : "");

/** Approve or decline a request for more time on a task. Declining needs a reason (the task action enforces it). */
export async function decideTimeRequest(extensionId: unknown, approve: unknown, reason: unknown): Promise<Result<{ id: string }>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  const id = cleanId(extensionId);
  if (!id || typeof approve !== "boolean") return no("Invalid request.");
  const note = cleanReason(reason);
  if (!approve && note.length < 3) return no("Write the reason for declining.");
  const r = await decideHrTaskExtension(id, { approve, note: note || undefined });
  if (r.success) refresh();
  return r;
}

/** Approve or decline an offer or stage-skip approval. Declining needs a reason (the hiring action enforces it). */
export async function decideHiringApproval(approvalId: unknown, approve: unknown, reason: unknown): Promise<Result<{ id: string; moveError?: string }>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  const id = cleanId(approvalId);
  if (!id || typeof approve !== "boolean") return no("Invalid request.");
  const note = cleanReason(reason);
  if (!approve && note.length < 5) return no("Write the reason for declining.");
  const r = await decideRecApproval({ id, decision: approve ? "APPROVE" : "REJECT", note: note || undefined });
  if (r.success) refresh();
  return r;
}

/** The one "to decide" count, for client parts such as the bell. 0 when signed out. */
export async function getMyDecisionCount(): Promise<Result<{ count: number }>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  return ok({ count: await countMyDecisions(ctx.viewer) });
}
