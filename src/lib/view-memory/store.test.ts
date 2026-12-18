import { describe, expect, it } from "vitest";
import {
  VIEW_MEMORY_MAX_ENTRIES,
  VIEW_MEMORY_PREFIX,
  isRecordPath,
  readViewMemory,
  sameValue,
  viewMemoryKey,
  writeViewMemory,
  type StorageLike,
} from "./store";

function fakeStorage(seed: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...seed };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = v;
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}

describe("view memory store", () => {
  it("remembers a value and gives it back", () => {
    const s = fakeStorage();
    writeViewMemory("u1", "/invoices#status", "OVERDUE", s);
    expect(readViewMemory("u1", "/invoices#status", s)).toBe("OVERDUE");
  });

  it("keeps each person's filters apart on a shared computer", () => {
    const s = fakeStorage();
    writeViewMemory("u1", "/leads#url", "status=NEW", s);
    expect(readViewMemory("u2", "/leads#url", s)).toBeUndefined();
  });

  it("forgets a key when undefined is written, and removes the empty blob", () => {
    const s = fakeStorage();
    writeViewMemory("u1", "/leads#url", "status=NEW", s);
    writeViewMemory("u1", "/leads#url", undefined, s);
    expect(readViewMemory("u1", "/leads#url", s)).toBeUndefined();
    expect(s.data[VIEW_MEMORY_PREFIX + "u1"]).toBeUndefined();
  });

  it("does nothing without a signed-in user or without storage", () => {
    const s = fakeStorage();
    writeViewMemory(null, "/leads#url", "x", s);
    expect(Object.keys(s.data)).toHaveLength(0);
    expect(readViewMemory("u1", "/leads#url", null)).toBeUndefined();
    expect(() => writeViewMemory("u1", "/leads#url", "x", null)).not.toThrow();
  });

  it("treats unreadable saved data as nothing saved", () => {
    const s = fakeStorage({ [VIEW_MEMORY_PREFIX + "u1"]: "{not json" });
    expect(readViewMemory("u1", "/leads#url", s)).toBeUndefined();
    writeViewMemory("u1", "/leads#url", "status=NEW", s);
    expect(readViewMemory("u1", "/leads#url", s)).toBe("status=NEW");
  });

  it("never throws when the browser refuses to store", () => {
    const s: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => writeViewMemory("u1", "/leads#url", "x", s)).not.toThrow();
  });

  it("drops the oldest entries past the cap", () => {
    const s = fakeStorage();
    for (let i = 0; i < VIEW_MEMORY_MAX_ENTRIES + 5; i++) {
      writeViewMemory("u1", `/p${i}#search`, "x", s, 1000 + i);
    }
    expect(readViewMemory("u1", "/p0#search", s)).toBeUndefined();
    expect(readViewMemory("u1", "/p4#search", s)).toBeUndefined();
    expect(readViewMemory("u1", "/p5#search", s)).toBe("x");
    expect(readViewMemory("u1", `/p${VIEW_MEMORY_MAX_ENTRIES + 4}#search`, s)).toBe("x");
  });
});

describe("view memory keys", () => {
  it("spots a single record's page", () => {
    expect(isRecordPath("/leads/cmu9pyohn0536ehoi02k1yf6x")).toBe(true);
    expect(isRecordPath("/bookings/cmu9pyohn0536ehoi02k1yf6x/edit")).toBe(true);
    expect(isRecordPath("/x/3f2b8c1e-7a4d-4e2b-9c1a-0d5e6f7a8b9c")).toBe(true);
    expect(isRecordPath("/invoices/20261218")).toBe(true);
  });

  it("does not mistake a list page for a record", () => {
    for (const p of ["/leads", "/people/payroll/reimbursements", "/finance/reports/event-profitability", "/settings/assignment-rules", "/calendar", "/crm/inbox", "/performance/kra", "/"]) {
      expect(isRecordPath(p), p).toBe(false);
    }
  });

  it("keys ignore a trailing slash and any query string", () => {
    expect(viewMemoryKey("/leads/", "url")).toBe("/leads#url");
    expect(viewMemoryKey("/leads?status=NEW", "url")).toBe("/leads#url");
    expect(viewMemoryKey("", "search")).toBe("/#search");
  });

  it("compares plain values by content", () => {
    expect(sameValue(["a", "b"], ["a", "b"])).toBe(true);
    expect(sameValue({ from: "2026-12-01" }, { from: "2026-12-02" })).toBe(false);
    expect(sameValue("", "")).toBe(true);
  });
});
