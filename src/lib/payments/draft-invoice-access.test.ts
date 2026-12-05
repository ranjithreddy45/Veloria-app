import { describe, expect, it } from "vitest";
import { draftInvoiceRights, mayDeleteDraft, mayEditDraft } from "./draft-invoice-access";

const draft = (createdById: string) => ({ status: "DRAFT", createdById });

describe("draft invoice edit/delete rights", () => {
  it("lets a Sales rep edit and delete a draft they created", () => {
    const r = draftInvoiceRights("SALES_EXEC", "rep-1");
    expect(mayEditDraft(r, draft("rep-1"))).toBe(true);
    expect(mayDeleteDraft(r, draft("rep-1"))).toBe(true);
  });

  it("does not let a Sales rep change someone else's draft", () => {
    const r = draftInvoiceRights("SALES_EXEC", "rep-1");
    expect(mayEditDraft(r, draft("rep-2"))).toBe(false);
    expect(mayDeleteDraft(r, draft("rep-2"))).toBe(false);
  });

  it("never lets anyone edit or delete a billed invoice through this rule", () => {
    const sales = draftInvoiceRights("SALES_HEAD", "rep-1");
    const finance = draftInvoiceRights("FINANCE", "fin-1");
    for (const r of [sales, finance]) {
      expect(mayEditDraft(r, { status: "SENT", createdById: r.userId })).toBe(false);
      expect(mayDeleteDraft(r, { status: "SENT", createdById: r.userId })).toBe(false);
    }
  });

  it("lets Finance change any draft", () => {
    const r = draftInvoiceRights("FINANCE", "fin-1");
    expect(mayEditDraft(r, draft("rep-2"))).toBe(true);
    expect(mayDeleteDraft(r, draft("rep-2"))).toBe(true);
  });

  it("gives nothing to a role that can't create invoices", () => {
    const r = draftInvoiceRights("EVENT_COORDINATOR", "ec-1");
    expect(mayEditDraft(r, draft("ec-1"))).toBe(false);
    expect(mayDeleteDraft(r, draft("ec-1"))).toBe(false);
  });
});
