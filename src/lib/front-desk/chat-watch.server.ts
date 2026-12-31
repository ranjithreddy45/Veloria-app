import { prisma } from "@/lib/prisma";
import { AiSensyClient, AiSensyError } from "@/lib/whatsapp/aisensy/client";
import { normalizePushPhone } from "@/lib/push-api/leads/schema";
import { findNonCustomer } from "@/lib/crm/non-customer-number";
import { maskPhoneName } from "@/lib/crm/lead-name-mask";
import { addWorkingMinutes } from "@/lib/crm/working-hours";
import { formatIstDate, formatIstTime } from "@/lib/crm/follow-up-time";
import { istHour } from "@/lib/home/ist";
import { chatWatchMode, customerWaitingMode } from "./mode";
import { handledAt, readChat, waitOf, type WaitKind } from "./chat-rules";
import { answeredSince, ESCALATE_AFTER_WORKING_MIN, GIVE_UP_MS, openWatchedWait } from "./waiting.server";
import { sendPreview } from "./preview.server";

// ============================================================
// The chat watch: every few minutes, ask AiSensy about our leads' chats and
// note who is waiting (rules: chat-rules.ts).
//
// The team answers in AiSensy, which the CRM cannot see into. Its contact
// look-up is free and says when the customer wrote, when they asked for a
// person and whether one took over. That is enough to stop anyone being
// forgotten. It cannot list chats, so a person who is not a lead is not seen.
//
// Only WhatsAppChatState is written. With CHAT_WATCH_MODE=on, a wait goes to
// the normal "customer is waiting" alerts (CUSTOMER_WAITING_MODE applies). In
// preview the owner gets an email instead and the team sees nothing.
// ============================================================

/** About 1,700 people are watched: with 300 a run, everyone is checked in about half an hour. */
const PER_RUN = 300;
const CONCURRENCY = 4;
const RUN_LIMIT_MS = 45_000;
/** Nobody is alerted at night, so nothing is asked at night. */
const FIRST_HOUR_IST = 8;
const LAST_HOUR_IST = 22;

export interface ChatWatchResult {
  skipped?: string;
  checked: number;
  notInAiSensy: number;
  failed: number;
  waiting: number;
  alerted: number;
}

interface PoolRow {
  phoneKey: string;
  phone: string;
  contactId: string;
  leadId: string;
}

/**
 * Whom to ask about: one row per number, its newest visible lead. Open leads,
 * leads of the last 90 days, and anyone who wrote in the last 30. First the
 * people in a live conversation and today's leads, then the longest unchecked.
 */
async function pool(now: Date, limit: number): Promise<PoolRow[]> {
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  return prisma.$queryRaw<PoolRow[]>`
    WITH people AS (
      SELECT DISTINCT ON (right(regexp_replace(c."phone", '\\D', '', 'g'), 10))
        right(regexp_replace(c."phone", '\\D', '', 'g'), 10) AS "phoneKey",
        c."phone", c."id" AS "contactId", l."id" AS "leadId", l."status"::text AS "status", l."createdAt"
      FROM "Lead" l JOIN "Contact" c ON c."id" = l."contactId"
      WHERE l."deletedAt" IS NULL AND c."deletedAt" IS NULL
        AND length(regexp_replace(coalesce(c."phone", ''), '\\D', '', 'g')) >= 10
      ORDER BY 1, l."createdAt" DESC, l."id" DESC
    )
    SELECT p."phoneKey", p."phone", p."contactId", p."leadId"
    FROM people p LEFT JOIN "WhatsAppChatState" s ON s."phoneKey" = p."phoneKey"
    WHERE p."status" NOT IN ('WON', 'LOST') OR p."createdAt" >= ${ago(90)} OR s."lastCustomerAt" >= ${ago(30)}
    ORDER BY (coalesce(s."lastCustomerAt" >= ${ago(3)}, false) OR p."createdAt" >= ${ago(1)}) DESC,
      s."checkedAt" ASC NULLS FIRST, p."phoneKey"
    LIMIT ${limit}`;
}

async function aiSensyClient(): Promise<AiSensyClient | null> {
  const c = await prisma.whatsAppConfig.findFirst({ where: { isActive: true } });
  const projectId = c?.aisensyProjectId?.trim();
  const apiPassword = c?.aisensyApiPassword?.trim();
  if (c?.provider !== "AISENSY" || !projectId || !apiPassword) return null;
  return new AiSensyClient({ projectId, apiPassword, timeoutMs: 8_000, ...(c.aisensyApiEndpoint ? { baseUrl: c.aisensyApiEndpoint } : {}) });
}

interface Waiting {
  phoneKey: string;
  phone: string;
  leadId: string;
  contactId: string;
  kind: WaitKind;
  since: Date;
  previewedSince: Date | null;
}

/** Save what AiSensy said about one person; returns their wait, if any. */
async function save(row: PoolRow, raw: Record<string, unknown> | null, now: Date): Promise<Waiting | null> {
  const prev = await prisma.whatsAppChatState.findUnique({ where: { phoneKey: row.phoneKey } });
  const facts = raw
    ? readChat(raw)
    : { lastCustomerAt: null, lastMessageAt: null, askedAt: null, takenOver: false, closed: false };
  const before = prev && { ...prev, waitKind: prev.waitKind as WaitKind | null };
  const wait = waitOf(facts, before);
  const data = {
    contactId: row.contactId,
    leadId: row.leadId,
    ...facts,
    ...wait,
    handledAt: handledAt(facts, before, now),
    checkedAt: now,
  };
  await prisma.whatsAppChatState.upsert({ where: { phoneKey: row.phoneKey }, create: { phoneKey: row.phoneKey, ...data }, update: data });
  if (!wait.waitKind || !wait.waitingSince) return null;
  return { ...row, kind: wait.waitKind, since: wait.waitingSince, previewedSince: prev?.previewedSince ?? null };
}

export const waitReason = (kind: WaitKind) =>
  kind === "asked" ? "Asked for a person in the WhatsApp chat" : "Their last WhatsApp message has no reply";

/** Someone who asked is due at once; an unanswered message gets the owner's 10 working minutes first. */
export function isDue(kind: WaitKind, since: Date, now: Date): boolean {
  if (now.getTime() - since.getTime() > GIVE_UP_MS) return false;
  return kind === "asked" || now >= addWorkingMinutes(since, ESCALATE_AFTER_WORKING_MIN);
}

async function previewWaits(waits: Waiting[]): Promise<number> {
  const fresh: Waiting[] = [];
  for (const w of waits) {
    if (w.previewedSince?.getTime() === w.since.getTime()) continue;
    if (await answeredSince({ id: w.leadId, contactId: w.contactId }, w.since)) continue;
    fresh.push(w);
  }
  if (fresh.length === 0) return 0;
  const leads = await prisma.lead.findMany({
    where: { id: { in: fresh.map((w) => w.leadId) } },
    select: { id: true, title: true, contact: { select: { firstName: true, lastName: true } }, assignedTo: { select: { name: true } } },
  });
  const byId = new Map(leads.map((l) => [l.id, l]));
  const sent = await sendPreview(
    `${fresh.length} customer${fresh.length === 1 ? " is" : "s are"} waiting on WhatsApp`,
    fresh.map((w) => {
      const l = byId.get(w.leadId);
      const name = maskPhoneName(`${l?.contact?.firstName ?? ""} ${l?.contact?.lastName ?? ""}`.trim() || l?.title || "Customer");
      return [
        name,
        `${waitReason(w.kind)}, ${formatIstDate(w.since)}, ${formatIstTime(w.since)}.\nWould be told: ${l?.assignedTo?.name ?? "the Head of Sales (nobody owns the lead)"}.`,
      ];
    }),
  );
  if (!sent) return 0;
  for (const w of fresh) {
    await prisma.whatsAppChatState.updateMany({ where: { phoneKey: w.phoneKey }, data: { previewedSince: w.since } });
  }
  return fresh.length;
}

/**
 * AiSensy answers 400 to a mistyped number (a digit too many). Nobody can be
 * chatting from it, so it counts as "not in AiSensy": as a failure it would be
 * retried first in every run, and ten of them would end each run early. A 400
 * for a proper number is still a failure.
 */
async function lookUp(api: Pick<AiSensyClient, "getContactByMobile">, phone: string) {
  try {
    return await api.getContactByMobile(phone);
  } catch (e) {
    if (e instanceof AiSensyError && e.status === 400 && !normalizePushPhone(phone)) return null;
    throw e;
  }
}

/** One pass. Never sends anything to a customer. */
export async function watchWhatsAppChats(now: Date = new Date(), client?: Pick<AiSensyClient, "getContactByMobile"> | null): Promise<ChatWatchResult> {
  const r: ChatWatchResult = { checked: 0, notInAiSensy: 0, failed: 0, waiting: 0, alerted: 0 };
  const mode = chatWatchMode();
  if (mode === "off") return { skipped: "CHAT_WATCH_MODE is off", ...r };
  const hour = istHour(now);
  if (hour < FIRST_HOUR_IST || hour >= LAST_HOUR_IST) return { skipped: "Outside 8 AM to 10 PM", ...r };
  const api = client === undefined ? await aiSensyClient() : client;
  if (!api) return { skipped: "AiSensy is not the active WhatsApp provider", ...r };

  const queue = await pool(now, PER_RUN);
  const started = Date.now();
  const waits: Waiting[] = [];
  let stop = false;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let row = queue.shift(); row && !stop && Date.now() - started < RUN_LIMIT_MS; row = queue.shift()) {
        try {
          const raw = await lookUp(api, row.phone);
          r.checked++;
          if (!raw) r.notInAiSensy++;
          const wait = await save(row, raw, now);
          if (wait) waits.push(wait);
        } catch (e) {
          r.failed++;
          // Told to slow down, locked out, or the service is down: leave the rest for the next run.
          const status = e instanceof AiSensyError ? e.status : 0;
          if (status === 429 || status === 401 || status === 403 || r.failed >= 10) stop = true;
          if (stop || r.failed === 1) console.error("[CHAT_WATCH] look-up failed", { status, stopped: stop });
        }
      }
    }),
  );
  r.waiting = waits.length;

  const due: Waiting[] = [];
  for (const w of waits) {
    if (isDue(w.kind, w.since, now) && !(await findNonCustomer(w.phone))) due.push(w);
  }
  if (mode === "preview") {
    r.alerted = await previewWaits(due);
    return r;
  }
  if (customerWaitingMode() !== "on") return r;
  for (const w of due) {
    if (await openWatchedWait({ leadId: w.leadId, contactId: w.contactId, reason: waitReason(w.kind), since: w.since }, now)) r.alerted++;
  }
  return r;
}
