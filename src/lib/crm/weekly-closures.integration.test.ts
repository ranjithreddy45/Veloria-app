import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { prisma } from "@/lib/prisma";
import { loadWeeklyClosures } from "./weekly-closures.server";

// Real database, synthetic rows. Only against a database whose name ends in _test.
const live = /_test(\?|$)/.test(process.env.DATABASE_URL ?? "");
const tag = `wkc-${Date.now()}`;
const now = new Date("2026-12-30T06:00:00Z");
const at = (d: string) => new Date(`${d}T06:00:00Z`);
let n = 0;

async function user(name: string, role: string, isActive = true) {
  return prisma.user.create({ data: { name: `${tag} ${name}`, email: `${tag}-${name}@example.test`, role: role as never, isActive } });
}
async function closed(owner: string, quotedBy: string, paid: string[], over: { deletedAt?: Date } = {}) {
  n++;
  const c = await prisma.contact.create({ data: { firstName: tag, lastName: String(n), phone: `+9180${String(Date.now()).slice(-6)}${String(n).padStart(2, "0")}` } });
  const l = await prisma.lead.create({ data: { title: `${tag} ${n}`, contactId: c.id, createdById: owner, assignedToId: owner, source: "PHONE_INQUIRY", eventType: "WEDDING", ...over } as never });
  const i = await prisma.invoice.create({ data: { invoiceNumber: `${tag}-${n}`, contactId: c.id, subtotal: 1000, totalAmount: 1000, balanceDue: 1000, dueDate: at("2027-01-20"), status: "SENT", createdById: quotedBy } as never });
  await prisma.salesQuotation.create({ data: { quoteNumber: `${tag}-${n}`, status: "APPROVED", leadId: l.id, invoiceId: i.id, eventDate: at("2027-02-01"), grandTotal: 1000, inputsJson: {}, createdById: quotedBy } as never });
  for (const p of paid) await prisma.payment.create({ data: { invoiceId: i.id, amount: 100, method: "UPI", status: "COMPLETED", paidAt: at(p) } as never });
  return l.id;
}

describe.skipIf(!live)("weekly closures", () => {
  const id: Record<string, string> = {};
  beforeAll(async () => {
    for (const [k, role, active] of [["A", "SALES_HEAD", true], ["B", "SALES_EXEC", true], ["Gone", "SALES_EXEC", false], ["Fin", "FINANCE", true]] as const) id[k] = (await user(k, role, active)).id;
    await prisma.salesTarget.create({ data: { userId: id.B!, year: 2026, month: 12, bookings: 5, bookingValue: 0 } as never });
    await closed(id.A!, id.Fin!, ["2026-12-29", "2026-10-06"]); // balance later: counts once, 5 Oct
    await closed(id.A!, id.A!, ["2026-12-27"]); // Sunday: week of 21 Dec
    await closed(id.B!, id.B!, ["2026-12-31"]); // dated ahead, still this week
    await closed(id.A!, id.A!, ["2026-12-22"], { deletedAt: now }); // hidden: nowhere
    await closed(id.A!, id.A!, ["2026-09-20"]); // before the 3 months
    const history = await closed(id.A!, id.A!, ["2026-10-07"]);
    await prisma.leadHistory.create({ data: { leadId: history, field: "OWNER", fromValue: id.Gone!, toValue: id.A!, via: "bulk", createdAt: at("2026-12-19") } });
    await prisma.activityLog.create({ data: { action: "BULK_ASSIGN", entityType: "lead", entityId: history, userId: id.A!, changes: { assignedToId: id.A! }, createdAt: new Date(at("2026-12-19").getTime() - 500) } });
    const log = await closed(id.A!, id.A!, ["2026-10-08"]);
    await prisma.activityLog.create({ data: { action: "REASSIGN_FROM_INACTIVE", entityType: "lead", entityId: log, userId: id.A!, changes: { assignedToId: { from: id.Gone!, to: id.A! } }, createdAt: at("2026-12-10") } });
    const quoted = await closed(id.A!, id.B!, ["2026-10-09"]);
    await prisma.activityLog.create({ data: { action: "REASSIGN_FROM_INACTIVE", entityType: "lead", entityId: quoted, userId: id.A!, changes: { assignedToId: { from: null, to: id.A! } }, createdAt: at("2026-12-18") } });
  });
  afterAll(async () => {
    // Other tests add up December's payments in the same database.
    const mine = { invoiceNumber: { startsWith: tag } };
    await prisma.payment.deleteMany({ where: { invoice: mine } });
    await prisma.salesQuotation.deleteMany({ where: { quoteNumber: { startsWith: tag } } });
    await prisma.invoice.deleteMany({ where: mine });
    await prisma.salesTarget.deleteMany({ where: { userId: { in: Object.values(id) } } });
    await prisma.$disconnect();
  });

  it("counts each lead once, for whoever held it then", async () => {
    const got = await loadWeeklyClosures(now);
    const mine = Object.fromEntries(
      got.rows.filter((r) => r.name.startsWith(tag)).map((r) => [r.name.slice(tag.length + 1), Object.fromEntries(got.weeks.flatMap((w, i) => (r.counts[i] ? [[w, r.counts[i]]] : [])))]),
    );
    expect(mine).toEqual({ A: { "2026-12-21": 1, "2026-10-05": 1 }, Gone: { "2026-10-05": 2 }, B: { "2026-12-28": 1, "2026-10-05": 1 } });
    expect(got.rows.find((r) => r.name === `${tag} Gone`)!.left).toBe(true);
  });
});
