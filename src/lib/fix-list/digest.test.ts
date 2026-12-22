import { describe, expect, it } from "vitest";
import {
  absoluteLink,
  ageText,
  buildDigest,
  buildPreviewEmail,
  groupByCheck,
  planRecipients,
  recipientStage,
  type DigestCheckInfo,
  type DigestInput,
  type DigestItem,
  type OpenFixItem,
} from "./digest";

const APP = "https://app.example.com";
const checks: DigestCheckInfo[] = [
  { key: "invoice_paid_not_covered", title: "Invoices marked Paid but not fully paid", howToFix: "Record the missing payment, or change the invoice status." },
  { key: "lead_paid_not_won", title: "Leads with a payment that are not Won", howToFix: "Mark the lead Won." },
];
const item = (id: string, over: Partial<DigestItem> = {}): DigestItem => ({
  id,
  checkKey: "lead_paid_not_won",
  label: `Lead ${id}`,
  href: `/leads/${id}`,
  ageDays: 1,
  ...over,
});
const base: DigestInput = { name: "Nayana Gowda", dayLabel: "Tue 22 Dec", items: [], team: [], checks, appUrl: APP };

describe("fix list digest: who gets what", () => {
  const now = new Date("2026-12-22T04:30:00Z");
  const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60 * 1000);
  // `age` = days since the problem began AND since first reminded, unless over-ridden.
  const open = (id: string, owner: string, age: number, over: Partial<OpenFixItem> = {}): OpenFixItem => ({
    id,
    checkKey: "lead_paid_not_won",
    ownerUserId: owner,
    label: id,
    href: `/leads/${id}`,
    since: daysAgo(age),
    firstNotifiedAt: daysAgo(age),
    ...over,
  });

  it("gives every open item to its owner, and items reminded 3+ days to the manager too", () => {
    const plans = planRecipients([open("a", "rep", 0), open("b", "rep", 3), open("c", "rep", 8)], new Map([["rep", ["boss"]]]), now);
    expect(plans.get("rep")?.own.map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(plans.get("boss")?.own).toEqual([]);
    expect(plans.get("boss")?.team.get("rep")?.map((i) => [i.id, i.ageDays])).toEqual([
      ["b", 3],
      ["c", 8],
    ]);
  });

  it("tells no manager about items reminded under 3 days", () => {
    const plans = planRecipients([open("a", "rep", 2)], new Map([["rep", ["boss"]]]), now);
    expect(plans.has("boss")).toBe(false);
  });

  it("counts from the first reminder: an old problem never reminded stays with the owner", () => {
    const plans = planRecipients(
      [open("old", "rep", 40, { firstNotifiedAt: null }), open("backlog", "rep", 40, { firstNotifiedAt: daysAgo(1) })],
      new Map([["rep", ["boss"]]]),
      now,
    );
    expect(plans.has("boss")).toBe(false);
    // the age shown is still the problem's age
    expect(plans.get("rep")?.own.map((i) => [i.id, i.ageDays])).toEqual([
      ["old", 40],
      ["backlog", 40],
    ]);
  });

  it("escalation always counts from the first reminder, even for an inactive owner", () => {
    const items = [open("a", "leaver", 5, { firstNotifiedAt: null })];
    expect(recipientStage(items[0], now, { unreachableOwners: new Set(["leaver"]) })).toBe("OWNER");
    expect(recipientStage(items[0], now)).toBe("OWNER");
  });

  it("never makes a person their own manager", () => {
    const plans = planRecipients([open("a", "ceo", 5)], new Map([["ceo", ["ceo", "md"]]]), now);
    expect(plans.get("ceo")?.team.size).toBe(0);
    expect(plans.get("md")?.team.get("ceo")?.map((i) => i.id)).toEqual(["a"]);
  });

  it("skips dismissed and fixed items", () => {
    const plans = planRecipients(
      [open("a", "rep", 5, { dismissedAt: now }), open("b", "rep", 5, { resolvedAt: now })],
      new Map([["rep", ["boss"]]]),
      now,
    );
    expect(plans.size).toBe(0);
  });
});

describe("fix list digest: the message", () => {
  it("says nothing about a person with nothing to fix", () => {
    const d = buildDigest(base);
    expect(d.ownCount).toBe(0);
    expect(d.whatsapp).toBeNull();
  });

  it("groups by check in the fixed order, oldest first, with absolute links", () => {
    const d = buildDigest({
      ...base,
      items: [item("l1", { ageDays: 0 }), item("i1", { checkKey: "invoice_paid_not_covered", label: "INV-0042", href: "/invoices/i1", ageDays: 4 }), item("l2", { ageDays: 5 })],
    });
    expect(d.subject).toBe("CRM fix list: 3 to fix");
    expect(d.bell.title).toBe("CRM fix list: 3 to fix");
    expect(d.bell.message).toBe("Invoices marked Paid but not fully paid: 1 · Leads with a payment that are not Won: 2");
    const at = (t: string) => d.html.indexOf(t);
    expect(at("Invoices marked Paid")).toBeLessThan(at("Leads with a payment"));
    expect(at("Lead l2")).toBeLessThan(at("Lead l1"));
    expect(d.html).toContain(`href="${APP}/invoices/i1"`);
    expect(d.html).toContain(`href="${APP}/fix-list"`);
    expect(d.html).toContain("Record the missing payment");
    expect(d.html).toContain("Hi Nayana,");
    expect(d.html).toContain("5 days");
    expect(d.html).toContain("since today");
    expect(d.text).toContain(`- INV-0042 (4 days): ${APP}/invoices/i1`);
    expect(d.itemIds.sort()).toEqual(["i1", "l1", "l2"]);
  });

  it("shows 10 lines per check, then 'and N more'", () => {
    const d = buildDigest({ ...base, items: Array.from({ length: 13 }, (_, i) => item(`x${i}`, { ageDays: i })) });
    expect(d.html).toContain("and 3 more");
    expect(d.text).toContain("and 3 more");
    expect(d.html).toContain("Lead x12");
    expect(d.html).not.toContain("Lead x2<");
    expect(d.itemIds).toHaveLength(13);
  });

  it("escapes everything and never links off the app", () => {
    const d = buildDigest({
      ...base,
      name: "<script>x</script>",
      items: [item("e", { label: `<img src=x onerror="a">`, href: "https://evil.example/" }), item("f", { href: "//evil.example/x" })],
    });
    expect(d.html).not.toContain("<script>");
    expect(d.html).not.toContain("<img");
    expect(d.html).toContain("&lt;img src=x onerror=&quot;a&quot;&gt;");
    expect(d.html).not.toContain("evil.example");
    expect(d.html).toContain(`href="${APP}/fix-list"`);
  });

  it("fills WhatsApp name, count, link in that order with no line breaks", () => {
    const d = buildDigest({ ...base, items: [item("a"), item("b")] });
    expect(d.whatsapp).toEqual({ name: "Nayana", count: "2", link: `${APP}/fix-list` });
    expect(Object.keys(d.whatsapp!)).toEqual(["name", "count", "link"]);
  });

  it("adds the team section for a manager, by person, most first", () => {
    const d = buildDigest({
      ...base,
      name: "Nickson",
      items: [item("own")],
      team: [
        { userId: "u1", name: "Rishav", items: [item("r1", { ageDays: 3 })] },
        { userId: "u2", name: "Sunitha", items: [item("s1", { ageDays: 9 }), item("s2", { ageDays: 4, checkKey: "invoice_paid_not_covered" })] },
      ],
    });
    expect(d.html).toContain("Your team — not fixed for 3+ days");
    expect(d.html.indexOf("Sunitha · 2 items")).toBeLessThan(d.html.indexOf("Rishav · 1 item"));
    expect(d.html).toContain("Invoices marked Paid but not fully paid");
    expect(d.teamCount).toBe(3);
    expect(d.ownCount).toBe(1);
    expect(d.bell.message).toContain("Your team: 3 not fixed for 3+ days");
    expect(d.text).toContain("Sunitha: 2 items");
    expect(d.itemIds.sort()).toEqual(["own", "r1", "s1", "s2"]);
    // only their own items start a reminder clock
    expect(d.ownItemIds).toEqual(["own"]);
  });

  it("a manager with nothing of their own still hears about the team, with no WhatsApp", () => {
    const d = buildDigest({ ...base, name: "Venkat", team: [{ userId: "u1", name: "Rishav", items: [item("r1", { ageDays: 3 })] }] });
    expect(d.subject).toBe("CRM fix list: your team has 1 not fixed for 3+ days");
    expect(d.bell.title).toBe(d.subject);
    expect(d.whatsapp).toBeNull();
  });
});

describe("fix list digest: helpers", () => {
  it("says the age simply", () => {
    expect([0, 1, 2].map(ageText)).toEqual(["since today", "1 day", "2 days"]);
  });

  it("makes app links absolute", () => {
    expect(absoluteLink("https://a.b/", "/leads/1")).toBe("https://a.b/leads/1");
    expect(absoluteLink("https://a.b", "javascript:alert(1)")).toBe("https://a.b/fix-list");
  });

  it("keeps an unknown check rather than dropping its items", () => {
    const g = groupByCheck([item("a", { checkKey: "new_check" })], checks);
    expect(g[0].check.title).toBe("new check");
    expect(g[0].items).toHaveLength(1);
  });
});

describe("fix list digest: preview", () => {
  it("puts everyone in one email and says nobody else got it", () => {
    const a = buildDigest({ ...base, items: [item("a")] });
    const b = buildDigest({ ...base, name: "Rishav <b>", items: [item("b"), item("c")] });
    const p = buildPreviewEmail(
      [
        { name: "Nayana", email: "n@x.com", channels: ["email", "bell", "WhatsApp"], digest: a },
        { name: "Rishav <b>", email: "r@x.com", channels: ["email", "bell"], digest: b },
      ],
      "Tue 22 Dec",
      APP,
    );
    expect(p.subject).toBe("[Preview] CRM fix list Tue 22 Dec: 2 people, 3 items");
    expect(p.html).toContain("Preview only: nobody else got anything");
    expect(p.html).toContain("Rishav &lt;b&gt;");
    expect(p.html).not.toContain("Rishav <b>");
    expect(p.html).toContain("would get: email, bell, WhatsApp");
    expect(p.html).toContain("Lead a");
    expect(p.html).toContain("Lead c");
    expect(p.text).toContain("===== Nayana");
  });

  it("starts with a short intro: what it is, mode, how many people, per check counts", () => {
    const a = buildDigest({ ...base, items: [item("a")] });
    const p = buildPreviewEmail([{ name: "Nayana", email: "n@x.com", channels: ["bell", "email"], digest: a }], "Tue 22 Dec", APP, {
      mode: "preview",
      checks: [
        { title: "Leads with a payment that are not Won", count: 4 },
        { title: "Invoices <marked> Paid", count: 0 },
      ],
      leftOut: ["Attendance & flags"],
    });
    const at = (t: string) => p.html.indexOf(t);
    expect(at("This is what the CRM fix list would send today")).toBeGreaterThan(-1);
    expect(at("This is what the CRM fix list would send today")).toBeLessThan(at("Nayana</div>"));
    expect(p.html).toContain("Mode: preview.");
    expect(p.html).toContain("<b>1 person</b> would get a message");
    expect(p.html).toContain("<li>Leads with a payment that are not Won: 4</li>");
    expect(p.html).not.toContain("Invoices &lt;marked&gt; Paid"); // zero counts are left out
    expect(p.html).toContain("Left out today because the check failed: Attendance &amp; flags.");
    expect(p.text).toContain("Mode: preview. 1 person would get a message.");
    expect(p.text).toContain("- Leads with a payment that are not Won: 4");
  });

  it("says so when the fix list is already on", () => {
    const p = buildPreviewEmail([], "Tue 22 Dec", APP, { mode: "on", checks: [] });
    expect(p.html).toContain("Mode: on.");
    expect(p.html).toContain("The fix list is on");
    expect(p.html).toContain("<b>0 people</b> would get a message");
    expect(p.html).toContain("Nothing to fix for anyone today.");
  });
});
