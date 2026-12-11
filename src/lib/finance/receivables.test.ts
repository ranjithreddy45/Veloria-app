import { describe, it, expect, vi, beforeEach } from "vitest";

// ============================================================
// postInvoiceIssued — concurrency with an in-place quote revision.
// Prisma and the journal poster are stubbed. What must hold:
//   - the invoice row is locked (a no-op write) BEFORE anything is read;
//   - the transaction runs at Serializable;
//   - a serialization failure / deadlock returns {posted:false, reason:"retry"}
//     (nothing posted; the next sweep posts the current total), never throws.
// ============================================================

const h = vi.hoisted(() => {
  const calls: string[] = [];
  const tx = {
    $executeRaw: vi.fn(async () => {
      calls.push("lock");
      return 1;
    }),
    finAccount: {
      count: vi.fn(async () => {
        calls.push("count");
        return 10;
      }),
      findUnique: vi.fn(async ({ where }: { where: { code: string } }) => ({ id: `acc-${where.code}` })),
    },
    finJournalEntry: {
      findFirst: vi.fn(async () => {
        calls.push("alreadyPosted");
        return null;
      }),
    },
    invoice: {
      findUnique: vi.fn(async () => {
        calls.push("invoice");
        return {
          id: "inv-1",
          invoiceNumber: "INV-1",
          totalAmount: 10500,
          subtotal: 10000,
          discountAmount: 0,
          cgstAmount: 250,
          sgstAmount: 250,
          igstAmount: 0,
          issueDate: new Date("2026-12-01T00:00:00.000Z"),
        };
      }),
    },
    payment: { findMany: vi.fn(async () => []) },
    finJournalLine: { findMany: vi.fn(async () => []) },
  };
  return { calls, tx, $transaction: vi.fn(), postWithinTx: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: h.$transaction } }));
vi.mock("./ledger", () => ({ postWithinTx: h.postWithinTx, reverseJournalEntry: vi.fn() }));

import { isSerializationOrDeadlock, postInvoiceIssued, RETRY_REASON } from "./receivables";

beforeEach(() => {
  h.calls.length = 0;
  vi.clearAllMocks();
  h.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(h.tx));
  h.postWithinTx.mockResolvedValue({ id: "je-1", entryNo: "JE/2026-27/00001" });
});

describe("postInvoiceIssued", () => {
  it("locks the invoice row first and runs Serializable", async () => {
    const r = await postInvoiceIssued("inv-1", "u-1");
    expect(r).toEqual({ posted: true, entryId: "je-1", entryNo: "JE/2026-27/00001" });
    expect(h.calls[0]).toBe("lock");
    expect(h.calls.indexOf("lock")).toBeLessThan(h.calls.indexOf("alreadyPosted"));
    expect(h.calls.indexOf("lock")).toBeLessThan(h.calls.indexOf("invoice"));
    expect(h.$transaction.mock.calls[0][1]).toMatchObject({ isolationLevel: "Serializable" });
    // The lock is a no-op write on the invoice's own row.
    const sql = (h.tx.$executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]]);
    expect(sql[0].join("?")).toMatch(/UPDATE "Invoice" SET "updatedAt" = "updatedAt" WHERE "id" = \?/);
    expect(sql[1]).toBe("inv-1");
    // Posted from the figures read under the lock.
    const posted = h.postWithinTx.mock.calls[0][1];
    expect(posted).toMatchObject({ sourceModule: "RECEIVABLE", sourceRefId: "inv-1" });
  });

  it("returns 'retry' (not an error) when a concurrent revision wins the race", async () => {
    h.$transaction.mockRejectedValueOnce(Object.assign(new Error("Transaction failed due to a write conflict or a deadlock"), { code: "P2034" }));
    expect(await postInvoiceIssued("inv-1")).toEqual({ posted: false, reason: RETRY_REASON });

    h.$transaction.mockRejectedValueOnce(
      Object.assign(new Error("Raw query failed. Code: `40001`. Message: `could not serialize access due to concurrent update`"), {
        code: "P2010",
        meta: { code: "40001" },
      })
    );
    expect(await postInvoiceIssued("inv-1")).toEqual({ posted: false, reason: RETRY_REASON });
  });

  it("still reports other failures by message", async () => {
    h.$transaction.mockRejectedValueOnce(new Error("Period 2026-27 P9 is closed — posting blocked."));
    expect(await postInvoiceIssued("inv-1")).toEqual({ posted: false, reason: "Period 2026-27 P9 is closed — posting blocked." });
  });

  it("is still a no-op when already posted", async () => {
    h.tx.finJournalEntry.findFirst.mockResolvedValueOnce({ id: "je-0" } as never);
    expect(await postInvoiceIssued("inv-1")).toEqual({ posted: false, reason: "already-posted" });
    expect(h.postWithinTx).not.toHaveBeenCalled();
  });
});

describe("isSerializationOrDeadlock", () => {
  it("recognises the shapes Prisma uses", () => {
    expect(isSerializationOrDeadlock({ code: "P2034" })).toBe(true);
    expect(isSerializationOrDeadlock({ code: "P2010", meta: { code: "40001" } })).toBe(true);
    expect(isSerializationOrDeadlock({ code: "P2010", meta: { code: "40P01" } })).toBe(true);
    expect(isSerializationOrDeadlock(new Error("deadlock detected"))).toBe(true);
    expect(isSerializationOrDeadlock(new Error("Period closed"))).toBe(false);
    expect(isSerializationOrDeadlock(null)).toBe(false);
  });
});
