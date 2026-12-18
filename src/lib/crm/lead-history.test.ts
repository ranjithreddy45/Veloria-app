import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  assignedAtPatch,
  callerVia,
  leadHistoryRows,
  recordLeadChange,
  recordLeadChanges,
  tryRecordLeadChange,
} from "./lead-history";
import { setLeadStatusGuarded } from "./lead-status";

const db = {
  user: { findMany: vi.fn() },
  leadHistory: { createMany: vi.fn() },
  lead: { findUnique: vi.fn(), update: vi.fn() },
};
const client = db as never;
const rows = () => db.leadHistory.createMany.mock.calls[0][0].data;

beforeEach(() => {
  vi.resetAllMocks();
  db.user.findMany.mockResolvedValue([
    { id: "asha", name: "Asha", email: "asha@x.in" },
    { id: "ravi", name: null, email: "ravi@x.in" },
    { id: "head", name: "Head", email: "head@x.in" },
  ]);
});

describe("assignedAtPatch", () => {
  const now = new Date("2026-12-18T10:00:00Z");
  it("is now for a new owner, null when un-assigned, and untouched when the owner stays", () => {
    expect(assignedAtPatch(null, "asha", now)).toEqual({ assignedAt: now });
    expect(assignedAtPatch("ravi", "asha", now)).toEqual({ assignedAt: now });
    expect(assignedAtPatch("asha", null, now)).toEqual({ assignedAt: null });
    expect(assignedAtPatch("asha", "", now)).toEqual({ assignedAt: null });
    expect(assignedAtPatch("asha", "asha", now)).toEqual({});
    expect(assignedAtPatch(undefined, "", now)).toEqual({});
  });
});

describe("callerVia", () => {
  it("keeps a path a screen may name and turns anything else into the lead page", () => {
    expect(callerVia("quotation")).toBe("quotation");
    expect(callerVia("whatsapp_inbox")).toBe("whatsapp_inbox");
    for (const bad of [undefined, null, "import", "made up", {}]) expect(callerVia(bad)).toBe("lead_page");
  });
});

describe("leadHistoryRows", () => {
  it("makes one row per field that really changed, and none for a field that was not written", () => {
    expect(
      leadHistoryRows([
        { leadId: "l1", before: { status: "NEW", assignedToId: null }, after: { status: "CONTACTED", assignedToId: "asha" } },
        { leadId: "l2", before: { status: "NEW" }, after: { status: "NEW" } },
        { leadId: "l3", before: { status: "NEW", assignedToId: "asha" }, after: { assignedToId: undefined } },
        { leadId: "l4", before: { assignedToId: "asha" }, after: { assignedToId: null } },
        { leadId: "l5", before: { assignedToId: null }, after: { assignedToId: "" } },
      ]),
    ).toEqual([
      { leadId: "l1", field: "STATUS", fromValue: "NEW", toValue: "CONTACTED" },
      { leadId: "l1", field: "OWNER", fromValue: null, toValue: "asha" },
      { leadId: "l4", field: "OWNER", fromValue: "asha", toValue: null },
    ]);
  });
});

describe("recordLeadChange(s)", () => {
  it("freezes the owners' and the actor's names, falling back to the email", async () => {
    await recordLeadChange(client, {
      leadId: "l1", before: { assignedToId: "ravi" }, after: { assignedToId: "asha" }, via: "lead_page", actorId: "head",
    });
    expect(rows()).toEqual([
      {
        leadId: "l1", field: "OWNER", fromValue: "ravi", toValue: "asha",
        fromLabel: "ravi@x.in", toLabel: "Asha", actorId: "head", actorName: "Head", via: "lead_page",
      },
    ]);
  });

  it("looks nobody up for a status change by someone whose name is known", async () => {
    await recordLeadChange(client, {
      leadId: "l1", before: { status: "NEW" }, after: { status: "LOST" }, via: "pipeline", actorId: "head", actorName: "Head",
    });
    expect(db.user.findMany).not.toHaveBeenCalled();
    expect(rows()[0]).toMatchObject({ field: "STATUS", fromLabel: null, toLabel: null, actorName: "Head" });
  });

  it("records the system as nobody", async () => {
    await recordLeadChange(client, {
      leadId: "l1", before: { status: "NEW" }, after: { status: "LOST" }, via: "automation", actorId: "system", actorName: "x",
    });
    expect(rows()[0]).toMatchObject({ actorId: null, actorName: null });
  });

  it("writes a batch in one insert, and nothing at all when nothing changed", async () => {
    const change = (leadId: string, from: string) => ({ leadId, before: { assignedToId: from }, after: { assignedToId: "asha" } });
    await recordLeadChanges(client, [change("l1", "ravi"), change("l2", "asha"), change("l3", "head")], { via: "bulk" });
    expect(db.leadHistory.createMany).toHaveBeenCalledTimes(1);
    expect(rows().map((r: { leadId: string }) => r.leadId)).toEqual(["l1", "l3"]);
    db.leadHistory.createMany.mockClear();
    await recordLeadChanges(client, [change("l2", "asha")], { via: "bulk" });
    expect(db.leadHistory.createMany).not.toHaveBeenCalled();
  });

  it("lets an error reach the transaction it is part of", async () => {
    db.leadHistory.createMany.mockRejectedValue(new Error("down"));
    await expect(
      recordLeadChange(client, { leadId: "l1", before: { status: "NEW" }, after: { status: "LOST" }, via: "pipeline" }),
    ).rejects.toThrow("down");
  });
});

describe("tryRecordLeadChange", () => {
  it("never throws, and leaves the lost rows in the log", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    db.leadHistory.createMany.mockRejectedValue(new Error("down"));
    await expect(
      tryRecordLeadChange(client, { leadId: "l1", before: { status: "NEW" }, after: { status: "LOST" }, via: "capture" }),
    ).resolves.toBeUndefined();
    const logged = JSON.parse(spy.mock.calls[0][1] as string);
    expect(logged).toMatchObject({ via: "capture", rows: [{ leadId: "l1", field: "STATUS", fromValue: "NEW", toValue: "LOST" }] });
    spy.mockRestore();
  });
});

describe("setLeadStatusGuarded", () => {
  it("records the status the lead had before", async () => {
    db.lead.findUnique.mockResolvedValue({ status: "NEW", eventDate: null, guestCount: null, eventType: null, bookingValue: null, qualifiedAt: null, wonAt: null });
    expect(await setLeadStatusGuarded(client, "l1", "CONTACTED")).toMatchObject({ ok: true, from: "NEW" });
    expect(rows()[0]).toMatchObject({ leadId: "l1", fromValue: "NEW", toValue: "CONTACTED", via: "status_guard" });
  });
});
