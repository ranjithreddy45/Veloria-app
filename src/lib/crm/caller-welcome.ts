import { prisma } from "@/lib/prisma";
import { CALLER_WELCOME_WINDOW_MS } from "./caller-type";

// Will marking this caller "Customer" send the approved welcome? The lead page
// shows the answer BEFORE anyone taps, and the action uses the same one.

export type WelcomePlan = { send: true; templateName: string; phone: string } | { send: false; reason: string };

export async function planCallerWelcome(
  lead: { source: string; createdAt: Date; contactId: string },
  now: Date = new Date(),
): Promise<WelcomePlan> {
  const [contact, config, alreadySent] = await Promise.all([
    prisma.contact.findUnique({ where: { id: lead.contactId }, select: { phone: true, tags: true } }),
    prisma.autoWelcomeConfig.findUnique({ where: { leadSource: lead.source as "PHONE_INQUIRY" } }),
    prisma.whatsAppMessage.count({
      where: { contactId: lead.contactId, direction: "OUTBOUND", status: { not: "FAILED" } },
    }),
  ]);
  if (!contact?.phone) return { send: false, reason: "there is no phone number" };
  if (contact.tags.includes("opted-out")) return { send: false, reason: "they asked for no messages" };
  if (!config?.isEnabled || !config.templateName.trim()) {
    return { send: false, reason: "the welcome is switched off for phone leads" };
  }
  if (alreadySent > 0) return { send: false, reason: "they already have a WhatsApp from us" };
  if (now.getTime() - lead.createdAt.getTime() > CALLER_WELCOME_WINDOW_MS) {
    return { send: false, reason: "the call was more than a day ago" };
  }
  return { send: true, templateName: config.templateName.trim(), phone: contact.phone };
}
