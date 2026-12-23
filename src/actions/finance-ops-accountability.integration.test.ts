// Finance accountability against a real Postgres: who holds what, who acted in
// time, how long others were kept waiting, and the history. Synthetic data
// only, *_test databases only. Nothing is sent.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session: { user: { id: string; role: string; name: string } | null } = { user: null };
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: () => {} }));
vi.mock("@/lib/payments/apply-capture", async (orig) => ({ ...(await orig<object>()), notifyCustomerOfPayment: async () => {} }));

import { prisma } from "@/lib/prisma";
import { installFinanceOpsGuards } from "@/lib/finance-ops/db-guards";
import { runFinanceOpsTick } from "@/lib/finance-ops/server/chase-runner";
import { loadAccountability, loadHistory } from "@/lib/finance-ops/server/accountability";
import { SINCE_KEY } from "@/lib/finance-ops/server/receivables";
import { istDayKey, shiftDayKey } from "@/lib/hr-ops/calendar";
import { askAboutItem, recordCall } from "./finance-ops-daily.actions";
import { approvePayments } from "./finance-ops.actions";
import { recordPayment } from "./payment.actions";

const IS_TEST_DB = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.endsWith("_test");
  } catch {
    return false;
  }
})();
const describe = vitestDescribe.skipIf(!IS_TEST_DB);
const U = Date.now();
const T = 120_000;
const now = () => new Date();
const today = istDayKey(new Date());
const month = today.slice(0, 7);
const ids = { md: "", fin: "", ops: "", contact: "", venue: "" };
const as = (id: string, role = "STAFF") => {
  session.user = { id, role, name: `user-${id.slice(-4)}` };
};
const name = (tag: string) => `Synthetic ${tag} ${U}`;

let seq = 0;
async function unpaidEvent(eventDay: string, total: number) {
  seq += 1;
  const bk = await prisma.booking.create({
    data: { bookingNumber: `BK-AC-${U}-${seq}`, eventName: `Synthetic gala ${U}-${seq}`, eventType: "WEDDING", date: new Date(`${eventDay}T00:00:00Z`), timeSlot: "EVENING", guestCount: 100, totalAmount: total, venueId: ids.venue, contactId: ids.contact, createdById: ids.fin },
  });
  return prisma.invoice.create({
    data: { invoiceNumber: `INV-AC-${U}-${seq}`, status: "SENT", dueDate: new Date(`${eventDay}T00:00:00Z`), subtotal: total, totalAmount: total, balanceDue: total, contactId: ids.contact, createdById: ids.fin, bookingId: bk.id },
  });
}
const itemFor = (invoiceId: string) => prisma.finChaseItem.findFirstOrThrow({ where: { entityId: invoiceId, status: "OPEN" } });

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installFinanceOpsGuards(prisma);
  const mk = (tag: string, role: "SUPER_ADMIN" | "FINANCE" | "OPERATIONS_HEAD") => prisma.user.create({ data: { email: `finacc-${tag}-${U}@test.local`, name: name(tag), role } });
  const [md, fin, ops] = await Promise.all([mk("md", "SUPER_ADMIN"), mk("fin", "FINANCE"), mk("ops", "OPERATIONS_HEAD")]);
  Object.assign(ids, { md: md.id, fin: fin.id, ops: ops.id });
  await prisma.hrOpsRoleGrant.createMany({ data: [{ userId: md.id, role: "CEO" }, { userId: fin.id, role: "FINANCE" }, { userId: ops.id, role: "EVENT_OPERATIONS" }] });
  const entity = await prisma.legalEntity.create({ data: { name: name("Entity"), shortCode: `S${String(U).slice(-5)}` } });
  await prisma.employee.create({ data: { empCode: `AC-${U}`, firstName: "Synthetic", lastName: "Ops", legalEntityId: entity.id, userId: ops.id } });
  ids.contact = (await prisma.contact.create({ data: { firstName: "Synthetic", lastName: `Host ${U}` } })).id;
  ids.venue = (await prisma.venue.create({ data: { name: name("Hall"), capacity: 300, pricePerSlot: 100000 } })).id;
  await prisma.hrOpsSetting.upsert({ where: { key: SINCE_KEY }, create: { key: SINCE_KEY, value: today }, update: { value: today } });
  await prisma.hrOpsFlag.upsert({ where: { key: "finance_ops" }, create: { key: "finance_ops", enabled: true }, update: { enabled: true } });
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  await prisma.hrOpsFlag.update({ where: { key: "finance_ops" }, data: { enabled: false } });
  await prisma.hrOpsRoleGrant.updateMany({ where: { userId: { in: Object.values(ids) }, revokedAt: null }, data: { revokedAt: new Date() } });
  await prisma.$disconnect();
});

describe("Finance accountability", () => {
  it(
    "follows an item from Finance to the person asked and back, and counts their wait against them",
    async () => {
      const inv = await unpaidEvent(shiftDayKey(today, 10), 80000);
      await runFinanceOpsTick(now(), { liveTemplate: null });
      const item = await itemFor(inv.id);
      // The deadline is well ahead, whatever time the test runs.
      await prisma.finChaseItem.update({ where: { id: item.id }, data: { dueAt: new Date(Date.now() + 86_400_000) } });
      const held = async () => (await loadAccountability(month, now())).held.find((h) => h.key === item.id)!;
      const person = async (id: string) => (await loadAccountability(month, now())).people.find((p) => p.key === id);

      as(ids.fin, "FINANCE");
      expect((await askAboutItem({ itemId: item.id, userId: ids.ops, note: "Did the host agree the menu?" })).success).toBe(true);
      expect((await held()).holder).toBe(name("ops"));
      expect(await person(ids.ops)).toMatchObject({ holding: 1, waits: 1, stillWaiting: 1, roles: "Event Operations" });
      // Asking is acting: on time for the Finance person who asked.
      expect(await person(ids.fin)).toMatchObject({ onTime: 1, late: 0, overdue: 0 });

      // The task is finished: the wait ends, and the item is Finance's again.
      const { waitingTaskId } = await prisma.finChaseItem.findUniqueOrThrow({ where: { id: item.id } });
      await prisma.hrTask.update({ where: { id: waitingTaskId! }, data: { status: "SUBMITTED", submittedAt: new Date() } });
      await runFinanceOpsTick(now(), { liveTemplate: null });
      expect((await prisma.finChaseItem.findUniqueOrThrow({ where: { id: item.id } })).waitingForUserId).toBeNull();
      expect((await held()).holder).not.toBe(name("ops"));
      expect(await person(ids.ops)).toMatchObject({ holding: 0, waits: 1, stillWaiting: 0 });

      expect((await recordCall({ itemId: item.id, note: "Will pay on Friday" })).success).toBe(true);
      expect(await held()).toMatchObject({ late: false, state: "Called once, money not in yet" });
    },
    T,
  );

  it(
    "shows an untouched item as late, with nobody having acted",
    async () => {
      const inv = await unpaidEvent(shiftDayKey(today, 12), 90000);
      await runFinanceOpsTick(now(), { liveTemplate: null });
      const item = await itemFor(inv.id);
      const before = (await loadAccountability(month, now())).people.reduce((n, p) => n + p.overdue, 0);
      // Far enough on that the deadline has passed.
      const later = new Date(Math.max(item.dueAt.getTime(), item.firstSeenAt.getTime()) + 5 * 86_400_000);
      // Shown to Finance only now: not late yet, whatever its own deadline was.
      expect((await loadAccountability(month, now())).held.find((x) => x.key === item.id)!.late).toBe(false);
      const view = await loadAccountability(month, later);
      const h = view.held.find((x) => x.key === item.id)!;
      expect(h.late).toBe(true);
      expect(h.state).toMatch(/ late$/);
      expect(view.people.reduce((n, p) => n + p.overdue, 0)).toBeGreaterThan(before);
    },
    T,
  );

  it(
    "keeps every step in the history, by name, and what the system stopped",
    async () => {
      const inv = await unpaidEvent(shiftDayKey(today, 40), 300000);
      as(ids.fin, "FINANCE");
      expect((await recordPayment({ invoiceId: inv.id, amount: 10000, method: "UPI" } as never)).success).toBe(true);
      const overLimit = await recordPayment({ invoiceId: inv.id, amount: 250000, method: "CASH" } as never);
      expect(overLimit.success).toBe(false);
      expect((await approvePayments({ runId: "nope", payoutIds: ["x"] })).success).toBe(false);

      const mine = await loadHistory({ month, person: ids.fin, text: inv.invoiceNumber });
      expect(mine.rows.map((r) => r.what)).toEqual(expect.arrayContaining(["Recorded a receipt", "Was stopped"]));
      expect(mine.rows.every((r) => r.by === name("fin"))).toBe(true);
      expect(mine.rows.find((r) => r.what === "Recorded a receipt")).toMatchObject({ amount: 10000, link: `/invoices/${inv.id}` });

      const blocked = await loadHistory({ month, person: ids.fin, group: "blocked" });
      expect(blocked.rows.map((r) => r.note)).toEqual(expect.arrayContaining(["Only the MD approves payments."]));
      expect(blocked.rows.some((r) => /Cash for one event can't go above/.test(r.note ?? ""))).toBe(true);
      const chasing = await loadHistory({ month, person: ids.fin, group: "chasing" });
      expect(chasing.rows.map((r) => r.what)).toEqual(expect.arrayContaining([`Asked ${name("ops")}`, "Called the customer"]));
      // Being stopped is not counted as something done.
      const all = await loadHistory({ month, person: ids.fin });
      expect((await loadAccountability(month, now())).people.find((p) => p.key === ids.fin)!.actions).toBe(all.total - blocked.total);
    },
    T,
  );
});
