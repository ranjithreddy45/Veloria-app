import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  calls: vi.fn(),
  spoken: vi.fn(),
  leads: vi.fn(),
  claim: vi.fn(),
  reclaim: vi.fn(),
  log: vi.fn(),
  nonCustomer: vi.fn(),
  wa: vi.fn(),
  bell: vi.fn(),
  email: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    callLog: { findMany: m.calls, findFirst: m.spoken },
    lead: { findMany: m.leads },
    cronLaneLease: { createMany: m.claim, updateMany: m.reclaim },
    whatsAppMessage: { create: m.log },
  },
}));
vi.mock("@/lib/notify", () => ({ notifyAwait: m.bell }));
vi.mock("@/lib/integrations/whatsapp", () => ({ sendWhatsApp: m.wa }));
vi.mock("@/lib/email", () => ({ sendEmail: m.email, isEmailConfigured: () => true }));
vi.mock("@/lib/crm/non-customer-number", () => ({ findNonCustomer: m.nonCustomer }));

import { parseMode } from "./mode";
import { isKnownCustomer } from "./missed-call-rules";
import { missedCallText, sendMissedCallReplies } from "./missed-call-reply.server";

const NOON_IST = new Date("2026-12-23T06:30:00Z");
const call = (over: Record<string, unknown> = {}) => ({
  createdAt: new Date(NOON_IST.getTime() - 10 * 60_000),
  contact: { id: "c1", firstName: "Asha", lastName: "Rao", phone: "+919876543210", deletedAt: null },
  ...over,
});
const lead = (over: Record<string, unknown> = {}) => ({ id: "l1", source: "WEBSITE", status: "NEW", callerType: null, assignedToId: "u1", ...over });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("MISSED_CALL_REPLY_MODE", "on");
  vi.stubEnv("MISSED_CALL_WHATSAPP_TEMPLATE", "missed_call_reply");
  vi.stubEnv("WHATSAPP_PREVIEW_TO", "owner@example.com");
  m.calls.mockResolvedValue([call()]);
  m.leads.mockResolvedValue([lead()]);
  m.spoken.mockResolvedValue(null);
  m.nonCustomer.mockResolvedValue(null);
  m.claim.mockResolvedValue({ count: 1 });
  m.reclaim.mockResolvedValue({ count: 0 });
  m.wa.mockResolvedValue({ success: true, messageId: "w1" });
  m.bell.mockResolvedValue(undefined);
  m.log.mockResolvedValue({});
  m.email.mockResolvedValue({ success: true });
});

describe("switches", () => {
  it("anything but preview or on is off", () => {
    for (const v of [undefined, "", "yes", "true", "1"]) expect(parseMode(v)).toBe("off");
    expect(parseMode(" ON ")).toBe("on");
    expect(parseMode("preview")).toBe("preview");
  });
});

describe("who is a known customer", () => {
  const l = (source: string, status = "NEW", callerType: string | null = null) => ({ source, status, callerType });
  it("knows people who enquired, were marked Customer, or were qualified", () => {
    expect(isKnownCustomer([l("WEBSITE")])).toBe(true);
    expect(isKnownCustomer([l("PHONE_INQUIRY", "CONTACTED", "CUSTOMER")])).toBe(true);
    expect(isKnownCustomer([l("PHONE_INQUIRY", "WON")])).toBe(true);
  });
  it("does not know a caller nobody has identified, or one with no visible lead", () => {
    expect(isKnownCustomer([])).toBe(false);
    for (const s of ["NEW", "NOT_CONNECTED", "CONTACT_NOT_CONNECTED", "CONTACTED", "LOST"]) {
      expect(isKnownCustomer([l("PHONE_INQUIRY", s)])).toBe(false);
    }
  });
  it("never treats someone marked vendor, staff or other as a customer", () => {
    for (const t of ["VENDOR", "STAFF", "OTHER"]) expect(isKnownCustomer([l("WEBSITE"), l("PHONE_INQUIRY", "LOST", t)])).toBe(false);
  });
});

describe("missed-call reply", () => {
  it("messages a known customer once and tells the lead's owner", async () => {
    expect(await sendMissedCallReplies(NOON_IST)).toMatchObject({ sent: 1, failed: 0 });
    expect(m.wa).toHaveBeenCalledWith({ to: "+919876543210", template: "missed_call_reply", language: "en", params: { "1": "Asha" } });
    expect(m.log.mock.calls[0]![0].data).toMatchObject({ content: missedCallText("Asha"), templateName: "missed_call_reply", status: "SENT" });
    expect(m.bell).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }));
    expect(JSON.stringify(m.bell.mock.calls)).not.toContain("9876543210");
  });

  it.each([
    ["an unidentified caller", () => m.leads.mockResolvedValue([lead({ source: "PHONE_INQUIRY" })])],
    ["a vendor or staff number", () => m.nonCustomer.mockResolvedValue({ kind: "VENDOR" })],
    ["someone already spoken to", () => m.spoken.mockResolvedValue({ id: "x" })],
    ["a number messaged in the last 24 hours", () => m.claim.mockResolvedValue({ count: 0 })],
    ["a deleted contact", () => m.calls.mockResolvedValue([call({ contact: { ...call().contact, deletedAt: new Date() } })])],
    ["a contact with no usable number", () => m.calls.mockResolvedValue([call({ contact: { ...call().contact, phone: "123" } })])],
  ])("sends nothing to %s", async (_n, arrange) => {
    arrange();
    await sendMissedCallReplies(NOON_IST);
    expect(m.wa).not.toHaveBeenCalled();
    expect(m.bell).not.toHaveBeenCalled();
  });

  it("sends nothing at night, when off, or without an approved template", async () => {
    expect((await sendMissedCallReplies(new Date("2026-12-23T16:00:00Z"))).skipped).toBeTruthy(); // 9:30 PM
    vi.stubEnv("MISSED_CALL_WHATSAPP_TEMPLATE", "");
    expect((await sendMissedCallReplies(NOON_IST)).skipped).toBeTruthy();
    vi.stubEnv("MISSED_CALL_REPLY_MODE", "off");
    expect((await sendMissedCallReplies(NOON_IST)).skipped).toBeTruthy();
    expect(m.calls).not.toHaveBeenCalled();
  });

  it("gives the team 10 minutes to ring back before writing", async () => {
    await sendMissedCallReplies(NOON_IST);
    expect(m.calls.mock.calls[0]![0].where.createdAt).toEqual({
      gte: new Date(NOON_IST.getTime() - 60 * 60_000),
      lte: new Date(NOON_IST.getTime() - 10 * 60_000),
    });
  });

  it("replies once when one person rang three times", async () => {
    m.calls.mockResolvedValue([call(), call(), call()]);
    expect((await sendMissedCallReplies(NOON_IST)).sent).toBe(1);
  });

  it("claims the number before sending, so a failed send is not repeated", async () => {
    m.wa.mockImplementation(async () => {
      expect(m.claim).toHaveBeenCalled();
      return { success: false, error: "no" };
    });
    expect(await sendMissedCallReplies(NOON_IST)).toMatchObject({ sent: 0, failed: 1 });
    expect(m.bell.mock.calls[0]![0].message).not.toContain("We sent");
  });

  it("preview emails the owner only, and does not use up the real reply", async () => {
    vi.stubEnv("MISSED_CALL_REPLY_MODE", "preview");
    expect(await sendMissedCallReplies(NOON_IST)).toMatchObject({ previewed: 1, sent: 0 });
    expect(m.wa).not.toHaveBeenCalled();
    expect(m.bell).not.toHaveBeenCalled();
    expect(m.log).not.toHaveBeenCalled();
    expect(m.email.mock.calls[0]![0].to).toEqual(["owner@example.com"]);
    expect(m.claim.mock.calls[0]![0].data[0].lane).toBe("missed-reply:preview:9876543210");
  });

  it("one failure does not stop the next customer", async () => {
    m.calls.mockResolvedValue([call(), call({ contact: { ...call().contact, id: "c2", phone: "+919876500000" } })]);
    m.leads.mockRejectedValueOnce(new Error("db")).mockResolvedValue([lead()]);
    expect(await sendMissedCallReplies(NOON_IST)).toMatchObject({ sent: 1, failed: 1 });
  });
});
