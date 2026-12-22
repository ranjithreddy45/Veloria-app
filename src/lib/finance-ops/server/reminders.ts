// finance-ops step 3: customer payment reminders over WhatsApp (spec §5).
//
// A reminder is written to FinCustomerReminder by the tick. It is sent only if
// ALL of these held when it was written (otherwise it stays LOGGED for ever):
//   - the finance_ops switch is on;
//   - outbound is live: production + HR_OPS_OUTBOUND_LIVE=1 + the HR-ops
//     "outbound" switch (the same sandbox rule as the HR-ops outbox);
//   - a template name is saved in HrOpsSetting "finops.reminderTemplate"
//     (empty by default, so shipping this sends nothing).
// Reminders logged while sending was off never go out later.
//
// At most once, across every pm2 worker: a worker claims the row
// (QUEUED -> SENDING) with a conditional update before it sends; a row
// claimed and then interrupted is never retried. Just before sending it
// re-checks that money is still owed, the booking is not cancelled and the
// customer has not switched WhatsApp payment messages off.
import "server-only";
import { prisma } from "@/lib/prisma";
import { sendWhatsApp } from "@/lib/integrations/whatsapp";
import { formatWhatsAppFailure } from "@/lib/whatsapp/failure-reason";
import { customerLogins, whatsappAllowedByPreferences } from "@/lib/customer-notify";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { outboundLive } from "@/lib/hr-ops/server/engine-runner";
import { inCustomerWindow, reminderSendRefusal, reminderTemplateParams, reminderText } from "@/lib/finance-ops/chase";

export const REMINDER_TEMPLATE_KEY = "finops.reminderTemplate";
/** When sending was last switched on, and with which template ({ at, template }). Cleared while off. */
export const REMINDER_LIVE_SINCE_KEY = "finops.reminderLiveSince";
/** Template language sent with every reminder (English). */
export const REMINDER_LANGUAGE = "en";
/** The Settings → Notifications key the customer can switch off. */
const PREFERENCE_KEY = "payment_due";

export async function reminderTemplateName(): Promise<string | null> {
  const row = await prisma.hrOpsSetting.findUnique({ where: { key: REMINDER_TEMPLATE_KEY }, select: { value: true } });
  return typeof row?.value === "string" && row.value.trim() ? row.value.trim() : null;
}

/** The template to send with, or null when reminders are log-only. */
export async function remindersLiveTemplate(): Promise<string | null> {
  if (!(await isHrOpsFlagOn("finance_ops"))) return null;
  if (!(await outboundLive())) return null;
  return reminderTemplateName();
}

/**
 * The moment sending went on (with this template), or null while it is off.
 * Recorded the first time a run sees sending on, and cleared when it sees it
 * off, so switching it on again starts afresh. Only events reaching a stage
 * after this moment are sent: switching on never releases a backlog.
 */
export async function reminderLiveSince(now: Date, template: string | null): Promise<Date | null> {
  if (!template) {
    await prisma.hrOpsSetting.deleteMany({ where: { key: REMINDER_LIVE_SINCE_KEY } });
    return null;
  }
  const row = await prisma.hrOpsSetting.findUnique({ where: { key: REMINDER_LIVE_SINCE_KEY }, select: { value: true } });
  const v = row?.value as { at?: unknown; template?: unknown } | null | undefined;
  if (v && v.template === template && typeof v.at === "string" && !Number.isNaN(Date.parse(v.at))) return new Date(v.at);
  const value = { at: now.toISOString(), template };
  await prisma.hrOpsSetting.upsert({ where: { key: REMINDER_LIVE_SINCE_KEY }, create: { key: REMINDER_LIVE_SINCE_KEY, value }, update: { value } });
  return now;
}

export interface SendResult {
  sent: number;
  failed: number;
  skipped: number;
}

/**
 * Send the queued reminders. `liveTemplate` is the template chosen for this
 * run (remindersLiveTemplate()); null means sending is off now, and anything
 * still queued is skipped rather than kept for later.
 */
export async function sendQueuedReminders(now: Date, liveTemplate: string | null): Promise<SendResult> {
  const out: SendResult = { sent: 0, failed: 0, skipped: 0 };
  // Never at night: outside 10:00–19:00 IST queued reminders wait (still at most a day old).
  if (!inCustomerWindow(now)) return out;
  const queued = await prisma.finCustomerReminder.findMany({ where: { status: "QUEUED" }, orderBy: { createdAt: "asc" }, take: 100 });
  for (const r of queued) {
    // Claim it. Only one worker gets count 1.
    const claim = await prisma.finCustomerReminder.updateMany({ where: { id: r.id, status: "QUEUED" }, data: { status: "SENDING", claimedAt: now } });
    if (claim.count !== 1) continue;
    const finish = (status: "SENT" | "FAILED" | "SKIPPED", data: { error?: string; messageId?: string | null; text?: string } = {}) =>
      prisma.finCustomerReminder.update({ where: { id: r.id }, data: { status, ...(status === "SENT" ? { sentAt: now } : {}), ...data } });

    const template = liveTemplate;
    if (!template) {
      await finish("SKIPPED", { error: "Sending was switched off" });
      out.skipped++;
      continue;
    }
    const inv = await prisma.invoice.findUnique({
      where: { id: r.invoiceId },
      select: {
        status: true,
        balanceDue: true,
        contactId: true,
        booking: { select: { status: true } },
        contact: { select: { id: true, firstName: true, email: true, phone: true, deletedAt: true } },
      },
    });
    const contact = inv?.contact && !inv.contact.deletedAt ? inv.contact : null;
    let optedOut = false;
    if (contact) {
      const { contactUserIds } = await customerLogins(contact.id, contact, null, "HOST_ONLY");
      const prefs = contactUserIds.length
        ? (await prisma.user.findMany({ where: { id: { in: contactUserIds } }, select: { notificationPreferences: true } })).map((u) => u.notificationPreferences)
        : [];
      optedOut = prefs.some((p) => !whatsappAllowedByPreferences(p, PREFERENCE_KEY));
    }
    const balance = inv ? Number(inv.balanceDue) : 0;
    const refusal = reminderSendRefusal({
      createdAt: r.createdAt,
      now,
      invoiceStatus: inv?.status ?? null,
      balance,
      bookingStatus: inv?.booking?.status ?? null,
      contactLive: !!contact,
      phone: contact?.phone ?? null,
      optedOut,
    });
    if (refusal || !contact) {
      await finish("SKIPPED", { error: refusal ?? "No customer" });
      out.skipped++;
      continue;
    }

    // Never ask for more than is still owed.
    const amount = Math.min(Number(r.amount), balance);
    const params = reminderTemplateParams({ amount, dueDay: r.dueDay, eventDay: r.eventDay, link: r.link });
    const text = reminderText(params);
    let ok = false;
    let messageId: string | null = null;
    let error = "";
    try {
      const res = await sendWhatsApp({ to: contact.phone!, template, params: { ...params }, language: REMINDER_LANGUAGE });
      ok = res.success;
      messageId = res.messageId ?? null;
      error = res.error ?? "";
    } catch (e) {
      error = e instanceof Error ? e.message : "WhatsApp send failed";
    }
    await finish(ok ? "SENT" : "FAILED", { messageId, text, ...(ok ? {} : { error: formatWhatsAppFailure(error || "The WhatsApp provider refused the message.") }) });
    // The contact's WhatsApp history, like every other customer message.
    await prisma.whatsAppMessage
      .create({
        data: {
          direction: "OUTBOUND",
          content: text,
          templateName: template,
          status: ok ? "SENT" : "FAILED",
          whatsappId: messageId,
          failureReason: ok ? null : formatWhatsAppFailure(error || "The WhatsApp provider refused the message."),
          contactId: contact.id,
        },
      })
      .catch((e) => console.error("[FINANCE_OPS] WhatsApp history write failed", e));
    if (ok) out.sent++;
    else out.failed++;
  }
  return out;
}
