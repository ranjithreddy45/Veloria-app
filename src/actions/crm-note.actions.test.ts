import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  crmNote: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));
const recordFirstContactMock = vi.hoisted(() => vi.fn(async () => {}));
const touchLeadMock = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("@/../auth", () => ({ auth: vi.fn(async () => ({ user: { id: "rep", name: "Rep", role: "SALES_EXEC" } })) }));
vi.mock("@/lib/permissions", () => ({ hasPermission: () => true }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/crm/first-contact", () => ({ recordFirstContact: recordFirstContactMock }));
vi.mock("@/lib/crm/engagement", () => ({ touchLead: touchLeadMock }));

import { addCrmNote, deleteCrmNote, editCrmNote } from "./crm-note.actions";

describe("logging a call on a lead", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.crmNote.create.mockResolvedValue({ id: "n1" });
  });

  it("rejects a call with no outcome — nothing is saved and nothing is triggered", async () => {
    for (const callOutcome of [undefined, null, "", "VOICEMAIL"]) {
      const res = await addCrmNote({ leadId: "l1", kind: "CALL", body: "Rang her", callOutcome });
      expect(res).toEqual({ success: false, error: "Pick what happened on the call." });
    }
    expect(db.crmNote.create).not.toHaveBeenCalled();
    expect(touchLeadMock).not.toHaveBeenCalled();
    expect(recordFirstContactMock).not.toHaveBeenCalled();
  });

  it.each(["CONNECTED", "FOLLOW_UP"])("%s reached the customer: touch + first contact (SLA stop, points)", async (outcome) => {
    const res = await addCrmNote({ leadId: "l1", kind: "CALL", body: "Spoke to her", callOutcome: outcome });
    expect(res.success).toBe(true);
    expect(db.crmNote.create.mock.calls[0][0].data).toMatchObject({ kind: "CALL", callOutcome: outcome, leadId: "l1" });
    expect(touchLeadMock).toHaveBeenCalledWith("l1", "CALL", { id: "rep", name: "Rep" });
    expect(recordFirstContactMock).toHaveBeenCalledWith("l1", "rep");
  });

  it.each(["NO_ANSWER", "BUSY"])("%s is saved and counts as a touch, but does not stop the SLA clock or pay points", async (outcome) => {
    const res = await addCrmNote({ leadId: "l1", kind: "CALL", body: "No pickup", callOutcome: outcome });
    expect(res.success).toBe(true);
    expect(db.crmNote.create.mock.calls[0][0].data).toMatchObject({ kind: "CALL", callOutcome: outcome });
    expect(touchLeadMock).toHaveBeenCalledWith("l1", "CALL", { id: "rep", name: "Rep" });
    expect(recordFirstContactMock).not.toHaveBeenCalled();
  });

  it("a plain note is a touch, never a first contact, and stores no outcome", async () => {
    const res = await addCrmNote({ leadId: "l1", kind: "NOTE", body: "Prefers evenings", callOutcome: "CONNECTED" });
    expect(res.success).toBe(true);
    expect(db.crmNote.create.mock.calls[0][0].data).toMatchObject({ kind: "NOTE", callOutcome: null });
    expect(touchLeadMock).toHaveBeenCalledWith("l1", "NOTE", { id: "rep", name: "Rep" });
    expect(recordFirstContactMock).not.toHaveBeenCalled();
  });

  it("editing rejects a made-up outcome and never re-runs first contact", async () => {
    db.crmNote.findUnique.mockResolvedValue({ authorId: "rep", leadId: null, contactId: "c1" });
    const bad = await editCrmNote("n1", { body: "x", callOutcome: "MAYBE" });
    expect(bad.success).toBe(false);
    expect(db.crmNote.update).not.toHaveBeenCalled();

    const ok = await editCrmNote("n1", { body: "x", callOutcome: "CONNECTED" });
    expect(ok.success).toBe(true);
    expect(recordFirstContactMock).not.toHaveBeenCalled();
  });

  it("a note on a lead is never edited or deleted, not even by its author", async () => {
    db.crmNote.findUnique.mockResolvedValue({ authorId: "rep", leadId: "l1", contactId: null });
    expect((await editCrmNote("n1", { body: "changed" })).success).toBe(false);
    expect((await deleteCrmNote("n1")).success).toBe(false);
    expect(db.crmNote.update).not.toHaveBeenCalled();
    expect(db.crmNote.delete).not.toHaveBeenCalled();
  });
});
