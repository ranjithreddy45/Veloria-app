import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  nonCustomerNumber: { findUnique: vi.fn() },
  user: { findMany: vi.fn() },
  $queryRaw: vi.fn(),
  contact: { findUnique: vi.fn() },
  autoWelcomeConfig: { findUnique: vi.fn() },
  whatsAppMessage: { count: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { callerUnknown, phoneKey } from "./caller-type";
import { findNonCustomer } from "./non-customer-number";
import { planCallerWelcome } from "./caller-welcome";

beforeEach(() => {
  vi.clearAllMocks();
  db.nonCustomerNumber.findUnique.mockResolvedValue(null);
  db.user.findMany.mockResolvedValue([]);
  db.$queryRaw.mockResolvedValue([]);
  db.contact.findUnique.mockResolvedValue({ phone: "+919000000001", tags: [] });
  db.autoWelcomeConfig.findUnique.mockResolvedValue({ isEnabled: true, templateName: "lead_welcome" });
  db.whatsAppMessage.count.mockResolvedValue(0);
});

describe("callerUnknown", () => {
  it("asks only about a call lead nobody has identified or moved on", () => {
    expect(callerUnknown({ source: "PHONE_INQUIRY", status: "NEW", callerType: null })).toBe(true);
    expect(callerUnknown({ source: "PHONE_INQUIRY", status: "NEW", callerType: "CUSTOMER" })).toBe(false);
    expect(callerUnknown({ source: "PHONE_INQUIRY", status: "QUALIFIED", callerType: null })).toBe(false);
    expect(callerUnknown({ source: "GOOGLE_ADS", status: "NEW", callerType: null })).toBe(false);
  });
  it("reads a number the same however it is written", () => {
    expect(phoneKey("+91 90000-00001")).toBe("9000000001");
    expect(phoneKey("09000000001")).toBe("9000000001");
    expect(phoneKey("123")).toBe("");
  });
});

describe("findNonCustomer", () => {
  it("knows a marked number, our staff, vendors and venue owners", async () => {
    db.nonCustomerNumber.findUnique.mockResolvedValueOnce({ kind: "OTHER", name: "Courier" });
    expect(await findNonCustomer("+919000000001")).toMatchObject({ kind: "OTHER", matchedBy: "marked" });
    db.user.findMany.mockResolvedValueOnce([{ id: "u1", name: "Asha", phone: "90000 00001" }]);
    expect(await findNonCustomer("+919000000001")).toMatchObject({ kind: "STAFF", name: "Asha" });
    db.$queryRaw.mockResolvedValueOnce([{ name: "Decor Co" }]);
    expect(await findNonCustomer("+919000000001")).toMatchObject({ kind: "VENDOR", name: "Decor Co" });
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: "Owner" }]);
    expect(await findNonCustomer("+919000000001")).toMatchObject({ kind: "OTHER", matchedBy: "venue_owner" });
  });
  it("treats everyone else, and a failed check, as a possible customer", async () => {
    expect(await findNonCustomer("+919000000001")).toBeNull();
    db.nonCustomerNumber.findUnique.mockRejectedValueOnce(new Error("db"));
    expect(await findNonCustomer("+919000000001")).toBeNull();
    expect(await findNonCustomer(null)).toBeNull();
  });
});

describe("planCallerWelcome", () => {
  const now = new Date("2026-12-18T10:00:00Z");
  const lead = { source: "PHONE_INQUIRY", contactId: "c1", createdAt: new Date("2026-12-18T09:00:00Z") };
  it("sends for a fresh call", async () => {
    expect(await planCallerWelcome(lead, now)).toEqual({ send: true, templateName: "lead_welcome", phone: "+919000000001" });
  });
  it("does not send when it would be late, repeated, unwanted or switched off", async () => {
    expect((await planCallerWelcome({ ...lead, createdAt: new Date("2026-12-16T09:00:00Z") }, now)).send).toBe(false);
    db.whatsAppMessage.count.mockResolvedValueOnce(1);
    expect((await planCallerWelcome(lead, now)).send).toBe(false);
    db.contact.findUnique.mockResolvedValueOnce({ phone: "+919000000001", tags: ["opted-out"] });
    expect((await planCallerWelcome(lead, now)).send).toBe(false);
    db.autoWelcomeConfig.findUnique.mockResolvedValueOnce({ isEnabled: false, templateName: "lead_welcome" });
    expect((await planCallerWelcome(lead, now)).send).toBe(false);
    db.contact.findUnique.mockResolvedValueOnce({ phone: null, tags: [] });
    expect((await planCallerWelcome(lead, now)).send).toBe(false);
  });
});
