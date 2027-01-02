import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// The portal shows a contract whose expiry day is over in India as Expired,
// whatever status is saved. Auth, the data and the sign form are mocked; the
// two pages are real.

const { list, one } = vi.hoisted(() => ({ list: vi.fn(), one: vi.fn() }));

vi.mock("@/../auth", () => ({ auth: async () => ({ user: { id: "u1", role: "CLIENT" } }) }));
vi.mock("@/actions/contract.actions", () => ({ getPortalContracts: list, getPortalContract: one }));
vi.mock("@/components/layout/page-header", () => ({ PageHeader: () => null }));
vi.mock("./[contractId]/_components/portal-sign-form", () => ({ PortalSignForm: () => "SIGN FORM" }));

import PortalContractsPage from "./page";
import PortalContractDetailPage from "./[contractId]/page";

const contract = (status: string, expiresAt: string | null) => ({
  id: "k1",
  title: "Hall agreement",
  status,
  content: "Terms",
  sentAt: "2027-01-02T06:00:00.000Z",
  signedAt: null,
  expiresAt,
  signerName: null,
  signatureData: null,
  createdAt: "2027-01-02T06:00:00.000Z",
  eventName: null,
  bookingNumber: null,
  booking: null,
  contact: { firstName: "Asha", lastName: "Rao", company: null },
});

const YESTERDAY = "2027-01-13T18:30:00.000Z"; // 14 Jan at India midnight
const TODAY = "2027-01-14T18:30:00.000Z";

async function listHtml(status: string, expiresAt: string | null) {
  list.mockResolvedValue([contract(status, expiresAt)]);
  return renderToStaticMarkup(await PortalContractsPage());
}

async function pageHtml(status: string, expiresAt: string | null) {
  one.mockResolvedValue(contract(status, expiresAt));
  return renderToStaticMarkup(await PortalContractDetailPage({ params: Promise.resolve({ contractId: "k1" }) }));
}

beforeEach(() => {
  // 00:10 on 15 Jan in India, still 14 Jan in UTC.
  vi.useFakeTimers({ now: new Date("2027-01-14T18:40:00.000Z"), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the portal's contract list", () => {
  it.each(["SENT", "VIEWED"])("moves a %s contract past its expiry day out of the signing list", async (status) => {
    const html = await listHtml(status, YESTERDAY);
    expect(html).not.toContain("Awaiting your signature");
    expect(html).not.toContain("Sign now");
    expect(html).toMatch(/Expired <span class="numeric">14 Jan 2027/);
  });

  it.each([TODAY, null])("keeps a contract expiring %s in the signing list", async (expiresAt) => {
    const html = await listHtml("VIEWED", expiresAt);
    expect(html).toContain("Awaiting your signature");
    expect(html).toContain("Sign now");
    expect(html).not.toContain("Expired");
  });

  it("leaves a signed contract signed", async () => {
    expect(await listHtml("SIGNED", YESTERDAY)).not.toContain("Expired");
  });
});

describe("the portal's contract page", () => {
  it("does not say Viewed next to the expired notice", async () => {
    const html = await pageHtml("VIEWED", YESTERDAY);
    expect(html).toContain("This one has expired");
    expect(html).not.toContain("Viewed");
    expect(html).not.toContain("SIGN FORM");
    expect(html.match(/Expired<\/span>/g)).toHaveLength(2);
  });

  it("can still be signed on its expiry day", async () => {
    const html = await pageHtml("VIEWED", TODAY);
    expect(html).toContain("Viewed");
    expect(html).toContain("SIGN FORM");
    expect(html).not.toContain("This one has expired");
  });

  it("keeps Signed on a signed contract past its expiry day", async () => {
    const html = await pageHtml("SIGNED", YESTERDAY);
    expect(html).toContain("Signed and settled");
    expect(html).not.toContain("Expired");
  });
});

describe("the clock around India midnight, at a month end", () => {
  // The expiry day is 31 Jan, saved either way the app saves a calendar day.
  const SAVED = [
    ["India midnight", "2027-01-30T18:30:00.000Z"],
    ["UTC midnight", "2027-01-31T00:00:00.000Z"],
  ] as const;
  const CLOCK = [
    ["31 Jan 00:00", "2027-01-30T18:30:00.000Z", false],
    ["31 Jan 05:29", "2027-01-30T23:59:00.000Z", false],
    ["31 Jan 05:30", "2027-01-31T00:00:00.000Z", false],
    ["31 Jan 10:00", "2027-01-31T04:30:00.000Z", false],
    ["31 Jan 23:59", "2027-01-31T18:29:59.000Z", false],
    ["1 Feb 00:00", "2027-01-31T18:30:00.000Z", true],
    ["1 Feb 00:30", "2027-01-31T19:00:00.000Z", true],
    ["1 Feb 05:30", "2027-02-01T00:00:00.000Z", true],
  ] as const;
  const cases = SAVED.flatMap(([how, expiresAt]) => CLOCK.map(([at, now, over]) => ({ how, expiresAt, at, now, over })));

  it.each(cases)("$at, saved at $how: expired is $over on the list and the page", async ({ expiresAt, now, over }) => {
    vi.setSystemTime(new Date(now));
    const rows = await listHtml("SENT", expiresAt);
    expect(rows.includes("Sign now")).toBe(!over);
    expect(rows.includes("Expired")).toBe(over);
    const page = await pageHtml("VIEWED", expiresAt);
    expect(page.includes("SIGN FORM")).toBe(!over);
    expect(page.includes("Viewed")).toBe(!over);
    expect(page.includes("This one has expired")).toBe(over);
  });
});
