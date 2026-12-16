import { describe, expect, it } from "vitest";
import { sortWorklist, worklistItem, type WorklistInput } from "./lead-worklist";
import { istAt } from "./follow-up-time";

const now = istAt("2026-12-18", 15, 0); // Fri 3 PM IST
const H = 3_600_000;
const base: WorklistInput = { status: "CONTACTED", createdAt: istAt("2026-12-01", 10), followUpDate: null, score: 50, lastContactAt: null };
const item = (o: Partial<WorklistInput>) => worklistItem({ ...base, ...o }, now);

describe("worklistItem", () => {
  it("a New lead with nothing logged is first, labelled with how long it has waited", () => {
    const w = item({ status: "NEW", createdAt: new Date(now.getTime() - 2 * H) });
    expect(w.bucket).toBe("NEW_UNCALLED");
    expect(w.label).toBe("New: no call logged (waiting 2 h)");
    expect(w.urgent).toBe(true);
  });
  it("a New lead that was called (even a minute before it was saved) is not 'uncalled'", () => {
    const created = new Date(now.getTime() - 2 * H);
    expect(item({ status: "NEW", createdAt: created, lastContactAt: new Date(created.getTime() - 5 * 60_000) }).bucket).not.toBe("NEW_UNCALLED");
  });
  it("only New leads count as uncalled, and only for 7 days", () => {
    expect(item({ status: "NOT_CONNECTED", createdAt: new Date(now.getTime() - H) }).bucket).not.toBe("NEW_UNCALLED");
    expect(item({ status: "NEW", createdAt: new Date(now.getTime() - 8 * 24 * H) })).toMatchObject({
      bucket: "STALE_NEW",
      label: "New: no call logged (waiting 8 d)",
      urgent: false,
    });
  });
  it("follow-up due earlier today with nothing since → DUE_NOW", () => {
    const w = item({ followUpDate: istAt("2026-12-18", 11, 30) });
    expect(w.bucket).toBe("DUE_NOW");
    expect(w.label).toBe("Follow-up due 11:30 AM");
  });
  it("a call within the hour before the due time handles it", () => {
    const due = istAt("2026-12-18", 11, 30);
    expect(item({ followUpDate: due, lastContactAt: new Date(due.getTime() - 30 * 60_000) }).bucket).toBe("OTHER_OPEN");
    expect(item({ followUpDate: due, lastContactAt: new Date(due.getTime() - 3 * H) }).bucket).toBe("DUE_NOW");
  });
  it("earlier days → OVERDUE; later today → LATER_TODAY; future → OTHER_OPEN", () => {
    expect(item({ followUpDate: istAt("2026-12-16", 17) }).bucket).toBe("OVERDUE");
    expect(item({ followUpDate: istAt("2026-12-18", 17) })).toMatchObject({ bucket: "LATER_TODAY", label: "Today 5:00 PM" });
    expect(item({ followUpDate: istAt("2026-12-19", 11) }).bucket).toBe("OTHER_OPEN");
  });
  it("a follow-up with no time chosen is due by 6 PM and never shows 12:00 AM", () => {
    expect(item({ followUpDate: istAt("2026-12-18", 0) })).toMatchObject({ bucket: "LATER_TODAY", label: "Today, by 6:00 PM" });
    const late = worklistItem({ ...base, followUpDate: istAt("2026-12-18", 0) }, istAt("2026-12-18", 19));
    expect(late).toMatchObject({ bucket: "DUE_NOW", label: "Follow-up due today (no time set)" });
  });
  it("a phone-enquiry lead counts the call it came from, even if synced up to 3 h later", () => {
    const created = new Date(now.getTime() - H);
    const call = new Date(created.getTime() - 2 * H);
    expect(item({ status: "NEW", source: "PHONE_INQUIRY", createdAt: created, lastContactAt: call }).bucket).not.toBe("NEW_UNCALLED");
    expect(item({ status: "NEW", source: "GOOGLE_ADS", createdAt: created, lastContactAt: call }).bucket).toBe("NEW_UNCALLED");
  });
  it("labels: just now, and no next follow-up after a handled one", () => {
    expect(item({ status: "NEW", createdAt: new Date(now.getTime() - 20_000) }).label).toBe("New: no call logged (just now)");
    const due = istAt("2026-12-17", 11);
    expect(item({ followUpDate: due, lastContactAt: new Date(due.getTime() + H) }).label).toBe("No next follow-up set");
  });
  it("Won / Lost go last", () => {
    expect(item({ status: "WON", followUpDate: istAt("2026-12-18", 11) }).bucket).toBe("CLOSED");
    expect(item({ status: "LOST" }).bucket).toBe("CLOSED");
  });
});

describe("sortWorklist", () => {
  it("orders the buckets and the rows inside them", () => {
    const rows: (WorklistInput & { id: string })[] = [
      { ...base, id: "closed", status: "WON", score: 99 },
      { ...base, id: "rest-hi", score: 90 },
      { ...base, id: "later", followUpDate: istAt("2026-12-18", 18) },
      { ...base, id: "overdue-old", followUpDate: istAt("2026-11-01", 9) },
      { ...base, id: "overdue-yday", followUpDate: istAt("2026-12-17", 9) },
      { ...base, id: "due-12", followUpDate: istAt("2026-12-18", 12) },
      { ...base, id: "due-10", followUpDate: istAt("2026-12-18", 10) },
      { ...base, id: "new-1h", status: "NEW", createdAt: new Date(now.getTime() - H) },
      { ...base, id: "new-5h", status: "NEW", createdAt: new Date(now.getTime() - 5 * H) },
      { ...base, id: "rest-lo", score: 10 },
    ];
    const order = sortWorklist(rows, (r) => worklistItem(r, now)).map((r) => r.id);
    expect(order).toEqual([
      "new-5h", "new-1h",
      "due-10", "due-12",
      "overdue-yday", "overdue-old",
      "later",
      "rest-hi", "rest-lo",
      "closed",
    ]);
  });
});
