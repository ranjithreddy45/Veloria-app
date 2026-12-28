// ============================================================
// The same person is found again, however many other contacts share the last
// four digits of their number. The lookup used to stop at 25 candidates: a
// number ending 9198 shares those digits with every "+91 98…" contact, so the
// right person could be left out and a second contact created. Real code
// against the test DB, one case per place that had the cap.
// ============================================================

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const authMock = vi.fn();
vi.mock("@/../auth", () => ({ auth: () => authMock() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/integrations/whatsapp", () => ({ sendWhatsApp: vi.fn().mockResolvedValue({ success: true }) }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/notify", () => ({ notify: vi.fn().mockResolvedValue(undefined), notifyAwait: vi.fn().mockResolvedValue(undefined) }));

import { prisma } from "@/lib/prisma";
import { captureLeadFromExternal } from "@/lib/lead-capture";
import { resolveQuotationContact } from "@/lib/sales/resolve-quotation-contact";
import { importSalesLeads } from "@/actions/lead-import.actions";
import { updateContact } from "@/actions/contact.actions";

const TAG = `Repeat${Date.now()}`;
const RUN = String(Date.now()).slice(-5);
/** Ten digits ending 9198, different for each case. */
const phoneFor = (n: number) => `7${RUN.slice(1)}${n}9198`;
let userId = "";

/** Someone already in the CRM, added after 40 others whose numbers contain 9198. */
async function existing(phone: string) {
  return (await prisma.contact.create({ data: { firstName: TAG, lastName: "Known", phone: `+91${phone}` }, select: { id: true } })).id;
}
const holders = (phone: string) => prisma.contact.count({ where: { phone: { contains: phone } } });

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: TAG, email: `${TAG}@t.local`, role: "ADMIN", isActive: true }, select: { id: true } })).id;
  authMock.mockResolvedValue({ user: { id: userId, role: "ADMIN", name: TAG } });
  await prisma.contact.createMany({
    data: Array.from({ length: 40 }, (_, i) => ({ firstName: TAG, lastName: "Crowd", phone: `+9198${RUN}${String(i).padStart(3, "0")}` })),
  });
});

afterAll(async () => {
  const contacts = await prisma.contact.findMany({
    where: { OR: [{ firstName: TAG }, { phone: { in: [1, 2, 3, 4].map((n) => `+91${phoneFor(n)}`) } }] }, select: { id: true },
  });
  const contactId = { in: contacts.map((c) => c.id) };
  const leadId = { in: (await prisma.lead.findMany({ where: { contactId }, select: { id: true } })).map((l) => l.id) };
  await prisma.leadFirstResponse.deleteMany({ where: { leadId } }).catch(() => {});
  await prisma.leadAttribution.deleteMany({ where: { leadId } }).catch(() => {});
  await prisma.task.deleteMany({ where: { leadId } }).catch(() => {});
  await prisma.crmNote.deleteMany({ where: { leadId } }).catch(() => {});
  await prisma.communication.deleteMany({ where: { contactId } }).catch(() => {});
  await prisma.lead.deleteMany({ where: { id: leadId } }).catch(() => {});
  await prisma.contact.deleteMany({ where: { id: contactId } }).catch(() => {});
  await prisma.activityLog.deleteMany({ where: { userId } }).catch(() => {});
  await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  await prisma.$disconnect();
});

describe("a repeat customer whose last four digits many others share", () => {
  it("an incoming enquiry goes on the contact they already have", async () => {
    const phone = phoneFor(1);
    const id = await existing(phone);
    const res = await captureLeadFromExternal({ name: `${TAG} Known`, phone, source: "WEBSITE" });
    expect(res).toMatchObject({ success: true, contactId: id });
    expect(await holders(phone)).toBe(1);
  });

  it("an imported sheet reuses the contact", async () => {
    const phone = phoneFor(2);
    await existing(phone);
    const res = await importSalesLeads([{ leadName: `${TAG} Known`, phone }] as never, {} as never);
    expect(res).toMatchObject({ success: true });
    expect(await holders(phone)).toBe(1);
  });

  it("a quotation with a typed-in customer finds the contact", async () => {
    const phone = phoneFor(3);
    const id = await existing(phone);
    expect(await resolveQuotationContact({ leadId: null, clientName: `${TAG} Known`, clientPhone: phone, clientEmail: null })).toBe(id);
  });

  it("editing another contact to the same number is refused", async () => {
    const phone = phoneFor(4);
    await existing(phone);
    const other = (await prisma.contact.create({ data: { firstName: TAG, lastName: "Other", phone: null }, select: { id: true } })).id;
    const res = await updateContact(other, { firstName: TAG, lastName: "Other", phone } as never);
    expect(res).toMatchObject({ success: false, error: expect.stringMatching(/phone number already exists/) });
  });

  it("someone new with the same last four digits is still a new contact", async () => {
    const res = await captureLeadFromExternal({ name: `${TAG} New`, phone: `6${RUN.slice(1)}59198`, source: "WEBSITE" });
    expect(res.success).toBe(true);
    const c = await prisma.contact.findUniqueOrThrow({ where: { id: res.contactId! }, select: { phone: true, firstName: true } });
    expect(c).toEqual({ phone: `+916${RUN.slice(1)}59198`, firstName: TAG });
  });
});
