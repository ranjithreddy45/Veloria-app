import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ============================================================
// An invoice is overdue from the day AFTER its due date, by India's calendar.
// The "due soon" half of the job keeps the window it always had.
// ============================================================

type Inv = { id: string; dueDate: Date; status: string; contactId: null; bookingId: null };
type Where = { dueDate: { lt?: Date; gte?: Date; lte?: Date }; status: { in: string[] } };

const h = vi.hoisted(() => ({ rows: [] as unknown[], fired: [] as string[] }));

vi.mock("@/lib/prisma", () => {
  const match = (w: Where) =>
    (h.rows as Inv[]).filter(
      (r) =>
        w.status.in.includes(r.status) &&
        (!w.dueDate.lt || r.dueDate < w.dueDate.lt) &&
        (!w.dueDate.gte || r.dueDate >= w.dueDate.gte) &&
        (!w.dueDate.lte || r.dueDate <= w.dueDate.lte),
    );
  return {
    prisma: {
      invoice: {
        updateMany: async ({ where, data }: { where: Where; data: { status: string } }) => {
          const hit = match(where);
          hit.forEach((r) => (r.status = data.status));
          return { count: hit.length };
        },
        findMany: async ({ where }: { where: Where }) => match(where),
      },
    },
  };
});
vi.mock("@/lib/workflow-executor", () => ({
  triggerWorkflows: async (_event: string, ctx: { invoiceId: string }) => void h.fired.push(ctx.invoiceId),
}));

import { istDayHasPassed } from "@/lib/india-time";
import { GET } from "./route";

const inv = (id: string, due: string, status = "SENT"): Inv => ({ id, dueDate: new Date(due), status, contactId: null, bookingId: null });
const statusOf = (id: string) => (h.rows as Inv[]).find((r) => r.id === id)!.status;

// Every way a due day of 15 Jan 2027 is saved.
const due15 = () => [
  inv("india-midnight", "2027-01-14T18:30:00.000Z"),
  inv("utc-midnight", "2027-01-15T00:00:00.000Z", "PARTIALLY_PAID"),
  inv("mid-day", "2027-01-15T09:30:00.000Z"),
  inv("last-minute", "2027-01-15T18:29:00.000Z"),
];

async function runAt(now: string) {
  vi.setSystemTime(new Date(now));
  const res = await GET(new Request("http://localhost/api/cron/invoice-due", { headers: { authorization: "Bearer test-secret" } }));
  return (await res.json()) as { markedOverdue: number; paymentDueFired: number };
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "test-secret");
  vi.useFakeTimers();
  h.rows = due15();
  h.fired = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("invoice-due daily job", () => {
  it.each([
    ["12:01 am", "2027-01-14T18:31:00.000Z"],
    ["7:30 am, when the daily job runs", "2027-01-15T02:00:00.000Z"],
    ["11:59 pm", "2027-01-15T18:29:30.000Z"],
  ])("marks nothing overdue on the due day itself (%s India)", async (_label, now) => {
    expect((await runAt(now)).markedOverdue).toBe(0);
    expect(statusOf("india-midnight")).toBe("SENT");
    expect(statusOf("utc-midnight")).toBe("PARTIALLY_PAID");
  });

  it("marks every kind of due day overdue from midnight in India", async () => {
    expect((await runAt("2027-01-15T18:30:00.000Z")).markedOverdue).toBe(4);
    expect((h.rows as Inv[]).every((r) => r.status === "OVERDUE")).toBe(true);
  });

  it("leaves drafts and settled invoices alone", async () => {
    h.rows = [inv("draft", "2027-01-01T00:00:00.000Z", "DRAFT"), inv("paid", "2027-01-01T00:00:00.000Z", "PAID")];
    expect((await runAt("2027-01-15T02:00:00.000Z")).markedOverdue).toBe(0);
  });

  it("fires PAYMENT_DUE for the same invoices as before: none for a due day already begun", async () => {
    h.rows = [...due15().slice(0, 2), inv("in-two-days", "2027-01-16T18:30:00.000Z"), inv("in-a-week", "2027-01-21T18:30:00.000Z")];
    await runAt("2027-01-15T02:00:00.000Z");
    expect(h.fired).toEqual(["in-two-days"]);
  });

  it("the database cutoff and istDayHasPassed give the same answer", async () => {
    for (const now of ["2027-01-15T02:00:00.000Z", "2027-01-15T18:29:59.000Z", "2027-01-15T18:30:00.000Z", "2027-01-16T02:00:00.000Z"]) {
      h.rows = due15();
      await runAt(now);
      for (const r of h.rows as Inv[]) expect(r.status === "OVERDUE", `${r.id} at ${now}`).toBe(istDayHasPassed(r.dueDate));
    }
  });
});
