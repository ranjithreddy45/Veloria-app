import { describe, expect, it } from "vitest";
import { applyHrOpsMenu, sidebarNavigation, WHATSAPP_CHATS_HREF, type HrOpsMenu } from "@/config/navigation";
import { customerSpokeLast, handledAt, readChat, waitOf } from "./chat-rules";

const at = (hhmm: string) => new Date(`2026-12-23T${hhmm}:00.000Z`);
const chat = (o: Record<string, unknown> = {}) => readChat({ is_closed: false, is_intervened: false, is_requesting: null, ...o });
const NOW = at("08:00");

describe("reading AiSensy's contact record", () => {
  it("reads milliseconds, ISO text and the request time", () => {
    const c = chat({ last_active: at("06:00").getTime(), last_message: at("06:01").toISOString(), is_requesting: at("06:00").toISOString() });
    expect(c).toEqual({ lastCustomerAt: at("06:00"), lastMessageAt: at("06:01"), askedAt: at("06:00"), takenOver: false, closed: false });
  });
  it("copes with the documented true/false request, and with nothing", () => {
    expect(chat({ last_active: at("06:00").getTime(), is_requesting: true }).askedAt).toEqual(at("06:00"));
    expect(chat({ is_requesting: false, last_active: "rubbish" })).toMatchObject({ askedAt: null, lastCustomerAt: null });
  });
});

describe("who is waiting", () => {
  const wrote = { last_active: at("06:00").getTime(), last_message: new Date(at("06:00").getTime() + 400).toISOString() };
  const answered = { last_active: at("06:00").getTime(), last_message: at("06:01").toISOString() };

  it("asked for a person: waiting even though the agent keeps talking", () => {
    expect(waitOf(chat({ ...answered, is_requesting: at("05:50").toISOString() }), null)).toEqual({ waitKind: "asked", waitingSince: at("05:50") });
  });
  it("nobody waits once a person takes over and replies, the agent replied, or the chat is closed", () => {
    const none = { waitKind: null, waitingSince: null };
    expect(waitOf(chat({ ...answered, is_requesting: at("05:50").toISOString(), is_intervened: true }), null)).toEqual(none);
    expect(waitOf(chat(answered), null)).toEqual(none);
    expect(waitOf(chat({ ...wrote, is_closed: true }), null)).toEqual(none);
    expect(waitOf(chat(), null)).toEqual(none);
  });
  it("their message is last: waiting, also when a person has the chat, from the first unanswered message", () => {
    expect(customerSpokeLast(chat(wrote))).toBe(true);
    expect(waitOf(chat({ ...wrote, is_intervened: true }), null)).toEqual({ waitKind: "quiet", waitingSince: at("06:00") });
    expect(waitOf(chat(wrote), { waitKind: "quiet", waitingSince: at("05:30") })).toEqual({ waitKind: "quiet", waitingSince: at("05:30") });
  });
  it("knows when a person dealt with it", () => {
    const prev = { waitKind: "asked" as const, waitingSince: at("05:50"), askedAt: at("05:50"), handledAt: null };
    expect(handledAt(chat({ ...answered, is_intervened: true }), prev, NOW)).toEqual(at("06:01"));
    expect(handledAt(chat(answered), prev, NOW)).toEqual(NOW); // taken over and finished between two checks
    expect(handledAt(chat({ ...wrote, is_intervened: true, is_requesting: null }), { ...prev, askedAt: null }, NOW)).toBeNull();
    expect(handledAt(chat({ ...answered, is_requesting: at("05:50").toISOString() }), prev, NOW)).toBeNull();
  });
});

describe("menu entry", () => {
  const has = (m: Partial<HrOpsMenu>) =>
    applyHrOpsMenu(sidebarNavigation, { simpleHome: false, isAdmin: false, roles: [], ...m }).some((i) => i.children?.some((c) => c.href === WHATSAPP_CHATS_HREF));
  it("shows unless hidden", () => {
    expect(has({})).toBe(true);
    expect(has({ hideWhatsAppChats: true })).toBe(false);
  });
});
