"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity-logger";
import { canChangeLeadAsync, leadViewer, NOT_YOUR_LEAD } from "@/lib/crm/lead-viewer";

/**
 * "I have replied": the customer who asked the WhatsApp AI agent for a person
 * has been answered. The CRM cannot see replies typed inside AiSensy, so a
 * person says so. Changes nothing on the lead itself.
 */
export async function markCustomerAnswered(leadId: string): Promise<{ success: true } | { success: false; error: string }> {
  try {
    const session = await auth();
    if (!session?.user?.id) return { success: false, error: "Unauthorized" };
    if (!hasPermission(session.user.role, "leads:update")) return { success: false, error: "Insufficient permissions" };
    const lead = await prisma.lead.findFirst({ where: { id: leadId, deletedAt: null } });
    if (!lead) return { success: false, error: "Lead not found" };
    if (!(await canChangeLeadAsync(await leadViewer(session.user), lead))) return { success: false, error: NOT_YOUR_LEAD };

    const { count } = await prisma.chatHandover.updateMany({
      where: { leadId, answeredAt: null },
      data: { answeredAt: new Date(), answeredVia: "button", answeredById: session.user.id },
    });
    if (count > 0) {
      await logActivity({
        userId: session.user.id,
        action: "waiting_customer_answered",
        entityType: "Lead",
        entityId: leadId,
        changes: { via: "button" },
      });
    }
    revalidatePath(`/leads/${leadId}`);
    return { success: true };
  } catch (e) {
    console.error("[MARK_CUSTOMER_ANSWERED_ERROR]", e);
    return { success: false, error: "Could not save. Try again." };
  }
}
