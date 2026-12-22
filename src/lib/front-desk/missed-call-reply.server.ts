import { CommunicationDirection } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { notifyAwait } from "@/lib/notify";
import { sendWhatsApp } from "@/lib/integrations/whatsapp";
import { formatWhatsAppFailure } from "@/lib/whatsapp/failure-reason";
import { canonicalPhone } from "@/lib/phone";
import { phoneKey } from "@/lib/crm/caller-type";
import { findNonCustomer } from "@/lib/crm/non-customer-number";
import { inSendingHours } from "@/lib/crm/follow-up-missed";
import { formatIstTime } from "@/lib/crm/follow-up-time";
import { welcomeGreetingName } from "@/lib/crm/greeting-name";
import { maskPhoneName } from "@/lib/crm/lead-name-mask";
import { QUALIFYING_CALL } from "@/lib/crm/lead-worklist";
import { missedCallReplyMode } from "./mode";
import { sendPreview } from "./preview.server";
import { isKnownCustomer, MISSED_DISPOSITIONS, REPLY_ONCE_EVERY_MS, REPLY_WITHIN_MS } from "./missed-call-rules";

// ============================================================
// "Sorry we missed your call" (WhatsApp plan; owner's yes, 23 Dec 2026).
//
// A missed inbound call from a customer WE ALREADY KNOW gets one WhatsApp, and
// the lead's owner gets a bell so the promised call back happens. Runs when
// CallVibe reports the call (about 8 minutes after it, by its own delay) and
// again from the 5-minute lane as a backstop.
//
// Nobody is messaged when: we don't know them (missed-call-rules.ts), they are
// a vendor / staff / marked number, we have already spoken since, the call is
// over an hour old, it is outside 9 AM to 9 PM, or they were sent one in the
// last 24 hours. The claim is a CronLaneLease row taken BEFORE sending, so a
// doubled run can never message someone twice; a failed send is not repeated.
// ============================================================

const MARKER = "missed-reply:";

export interface MissedCallReplyResult {
  skipped?: string;
  checked: number;
  sent: number;
  failed: number;
  previewed: number;
}

/** Take the number for the next 24 hours. False = already taken. */
async function claimNumber(key: string, mode: "preview" | "on", now: Date): Promise<boolean> {
  // Previews keep their own markers: a preview must not use up the real reply.
  const lane = `${MARKER}${mode === "preview" ? "preview:" : ""}${key}`;
  const until = new Date(now.getTime() + REPLY_ONCE_EVERY_MS);
  const { count } = await prisma.cronLaneLease.createMany({ data: [{ lane, leaseUntil: until }], skipDuplicates: true });
  if (count === 1) return true;
  const again = await prisma.cronLaneLease.updateMany({ where: { lane, leaseUntil: { lt: now } }, data: { leaseUntil: until } });
  return again.count === 1;
}

export async function sendMissedCallReplies(now: Date = new Date()): Promise<MissedCallReplyResult> {
  const r: MissedCallReplyResult = { checked: 0, sent: 0, failed: 0, previewed: 0 };
  const mode = missedCallReplyMode();
  if (mode === "off") return { skipped: "MISSED_CALL_REPLY_MODE is off", ...r };
  const template = process.env.MISSED_CALL_WHATSAPP_TEMPLATE?.trim();
  if (mode === "on" && !template) return { skipped: "No approved template set", ...r };
  if (!inSendingHours(now)) return { skipped: "Outside 9 am–9 pm India time", ...r };

  const calls = await prisma.callLog.findMany({
    where: {
      disposition: { in: [...MISSED_DISPOSITIONS] },
      createdAt: { gte: new Date(now.getTime() - REPLY_WITHIN_MS), lte: now },
      communication: { direction: CommunicationDirection.INBOUND },
    },
    orderBy: { createdAt: "desc" },
    select: {
      createdAt: true,
      contact: { select: { id: true, firstName: true, lastName: true, phone: true, deletedAt: true } },
    },
    take: 200,
  });
  r.checked = calls.length;

  const seen = new Set<string>();
  for (const call of calls) {
    const contact = call.contact;
    const key = phoneKey(contact.phone);
    if (!key || contact.deletedAt || seen.has(key)) continue; // newest call per number
    seen.add(key);
    try {
      const leads = await prisma.lead.findMany({
        where: { contactId: contact.id, deletedAt: null },
        orderBy: { createdAt: "desc" },
        select: { id: true, source: true, status: true, callerType: true, assignedToId: true },
      });
      if (!isKnownCustomer(leads) || (await findNonCustomer(contact.phone))) continue;
      const spoken = await prisma.callLog.findFirst({
        where: { contactId: contact.id, createdAt: { gt: call.createdAt }, ...QUALIFYING_CALL },
        select: { id: true },
      });
      if (spoken) continue;
      if (!(await claimNumber(key, mode, now))) continue;

      const lead = leads.find((l) => l.status !== "WON" && l.status !== "LOST") ?? leads[0]!;
      const firstName = welcomeGreetingName(contact.firstName);
      const text = missedCallText(firstName);
      const who = maskPhoneName(`${contact.firstName ?? ""} ${contact.lastName ?? ""}`.trim() || "Customer");

      if (mode === "preview") {
        const ok = await sendPreview(`Missed call from ${who}`, [
          ["Customer", who],
          ["Called at", formatIstTime(call.createdAt)],
          ["They would get", text],
          ["Lead", `${process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://app.theveloriagrand.com"}/leads/${lead.id}`],
        ]);
        if (ok) r.previewed++;
        continue;
      }

      const res = await sendWhatsApp({
        to: canonicalPhone(contact.phone!),
        template: template!,
        language: "en",
        params: { "1": firstName },
      });
      if (res.success) r.sent++;
      else r.failed++;
      // In the customer's WhatsApp history, like every message a person sends.
      await prisma.whatsAppMessage
        .create({
          data: {
            direction: "OUTBOUND",
            content: text,
            templateName: template,
            status: res.success ? "SENT" : "FAILED",
            whatsappId: res.messageId ?? null,
            failureReason: res.success ? null : formatWhatsAppFailure(res.error),
            contactId: contact.id,
          },
        })
        .catch((e) => console.error("[MISSED_CALL_REPLY] log failed", e));
      if (lead.assignedToId) {
        await notifyAwait({
          userId: lead.assignedToId,
          type: "SLA_WARNING",
          title: `Missed call: ${who}`,
          message: res.success
            ? `Rang at ${formatIstTime(call.createdAt)}. We sent a WhatsApp saying you will call back. Please call now.`
            : `Rang at ${formatIstTime(call.createdAt)} and nobody answered. Please call back now.`,
          actionUrl: `/leads/${lead.id}`,
          metadata: { kind: "MISSED_CALL_REPLY", leadId: lead.id },
        }).catch(() => {});
      }
    } catch (e) {
      r.failed++;
      console.error("[MISSED_CALL_REPLY] failed", { contactId: contact.id }, e);
    }
  }
  if (r.sent || r.failed || r.previewed) console.log("[MISSED_CALL_REPLY]", r);
  return r;
}

/**
 * The body of the template "missed_call_reply", word for word: it is what the
 * CRM shows in the customer's history. Change both together.
 */
export function missedCallText(firstName: string): string {
  return [
    `Hi ${firstName}, this is Veloria Grand. Sorry, we missed your call today. Our events team will call you back.`,
    "To save you time, you can reply here with:\n• Your event date\n• Number of guests\n• The area you prefer",
    "We will have the details ready when we call. If you already have a booking with us, just type your question here.",
  ].join("\n\n");
}
