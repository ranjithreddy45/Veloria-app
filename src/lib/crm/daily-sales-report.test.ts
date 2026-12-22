import { describe, expect, it } from "vitest";
import {
  ageingLine,
  closeRate,
  collectionsAttention,
  collectionsViewer,
  collectionsLine,
  highlights,
  needsAttention,
  pace,
  rankBadge,
  reportEmailHtml,
  reportForViewer,
  reportSubject,
  reportWhatsAppParams,
  rupees,
  shortVenue,
  targetLine,
  waText,
  type DailySalesReport,
  type ReportCollections,
} from "./daily-sales-report";

const report: DailySalesReport = {
  day: "Mon 21 Dec",
  month: "December",
  head: "Nickson Walter Fernandes",
  dayOfMonth: 21,
  team: { unit: "value", target: 8_000_000, achieved: 1_410_000, pct: 18, expectedPct: 65, toGo: 6_590_000, perDay: 599_091, daysLeft: 11 },
  today: { newLeads: 12, calls: 104, connected: 54, quotes: 3, advances: 1, advanceValue: 240_000 },
  people: [
    { name: "Nayana", unit: "value", target: 1_500_000, achieved: 579_325, pct: 39, toGo: 920_675, overdue: 4, newLeads: 3, calls: 30, connected: 12, quotes: 1, advances: 2, advanceValue: 220_000, engagedToday: 5, leadsMonth: 135, engagedMonth: 261, quotesMonth: 9, bookedMonth: 4, wonNoPay: 0, cold: 427 },
    { name: "Rishav Nahata", unit: "value", target: 2_000_000, achieved: 0, pct: 0, toGo: 2_000_000, overdue: 0, newLeads: 2, calls: 10, connected: 5, quotes: 0, advances: 0, advanceValue: 0, engagedToday: 0, leadsMonth: 31, engagedMonth: 85, quotesMonth: 1, bookedMonth: 0, wonNoPay: 1, cold: 0 },
  ],
  teams: [{ label: "Wedding", newLeadsToday: 2, leadsMonth: 40, advancesMonth: 3, valueMonth: 900_000 }],
  venues: [
    { name: "Veloria Grand — KR Puram", newLeadsToday: 1, leadsMonth: 20, quotesMonth: 5, advancesMonth: 2, valueMonth: 450_000 },
    { name: "No hall yet", newLeadsToday: 4, leadsMonth: 200, quotesMonth: 0, advancesMonth: 0, valueMonth: 0 },
  ],
};

describe("daily sales report", () => {
  it("writes rupees the Indian way", () => {
    expect(rupees(1_410_000)).toBe("₹14.1 L");
    expect(rupees(8_000_000)).toBe("₹80 L");
    expect(rupees(12_500_000)).toBe("₹1.3 Cr");
    expect(rupees(45_000)).toBe("₹45,000");
  });

  it("says how far behind an even month the team is", () => {
    expect(targetLine(report.team)).toContain("₹14.1 L of ₹80 L (18%), behind (should be at 65%)");
    expect(targetLine(null)).toBe("No target set for this month");
  });

  it("fills seven WhatsApp values with no line breaks", () => {
    const p = reportWhatsAppParams(report);
    expect(Object.keys(p)).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    for (const v of Object.values(p)) {
      expect(v).not.toMatch(/[\n\t]| {4}/);
      expect(v.length).toBeGreaterThan(0);
    }
    expect(p["4"]).toBe("🥇 Nayana 39% (₹5.8 L, 4 closed) | 🥈 Rishav 0% (₹0, 0 closed)");
    expect(p["6"]).toBe("KR Puram 2 (₹4.5 L)");
    expect(p["7"]).toBe("Nickson Walter Fernandes");
    expect(p["5"]).toBe("Wedding 40 leads, 3 closed");
  });

  it("keeps the seven values short enough for one WhatsApp message", () => {
    const long = { ...report, people: Array.from({ length: 12 }, (_, i) => ({ ...report.people[0], name: `Person${i} Surname` })) };
    const total = Object.values(reportWhatsAppParams(long)).reduce((n, v) => n + Array.from(v).length, 0);
    expect(total).toBeLessThanOrEqual(770);
  });

  it("ranks, paces and rates each person", () => {
    expect([0, 1, 2, 3].map(rankBadge)).toEqual(["🥇", "🥈", "🥉", "4."]);
    expect(closeRate({ bookedMonth: 17, engagedMonth: 261 })).toBe(7);
    expect(closeRate({ bookedMonth: 0, engagedMonth: 0 })).toBeNull();
    expect(pace({ pct: 70, achieved: 1 }, 65)).toBe("ahead");
    expect(pace({ pct: 39, achieved: 1 }, 65)).toBe("behind");
    expect(pace({ pct: 0, achieved: 0 }, 65)).toBe("none");
  });

  it("names today's good news and what needs attention, by first name", () => {
    expect(highlights(report.people)).toEqual([
      "🎉 Nayana closed 2 today (₹2.2 L)",
      "⚡ Nayana worked the most leads today (5)",
      "📝 Nayana got the most quotes approved today (1)",
      "🏆 Nayana has closed the most this month (4)",
    ]);
    expect(needsAttention(report.people, 21)).toEqual([
      "Nayana: 427 open leads not called or noted in 7 days",
      "Rishav: no booking yet this month (₹20 L to go)",
      "Rishav: no lead called or noted today",
      "Rishav: 1 lead marked Won this month with no payment recorded",
    ]);
    // Too early in the month to call out a missing booking.
    expect(needsAttention(report.people, 2)).not.toContain("Rishav: no booking yet this month (₹20 L to go)");
  });

  it("flattens and shortens WhatsApp text", () => {
    expect(waText("a\nb\t c    d")).toBe("a b c d");
    expect(waText("x".repeat(20), 10)).toHaveLength(10);
    expect(waText("  ")).toBe("-");
  });

  it("shortens our own venue names only", () => {
    expect(shortVenue("Veloria Grand - Electronic City")).toBe("Electronic City");
    expect(shortVenue("RD BELLANDUR")).toBe("RD BELLANDUR");
  });

  it("builds an email with every section and escapes names", () => {
    const html = reportEmailHtml({ ...report, people: [{ ...report.people[0], name: "<b>X</b>" }] }, "https://app.example.com");
    expect(html).toContain("December leaderboard");
    expect(html).toContain("Today's highlights");
    expect(html).toContain("Needs attention");
    expect(html).toContain("Each team");
    expect(html).toContain("Each venue");
    expect(html).not.toMatch(/>Won</);
    expect(html).toContain("&lt;b&gt;X&lt;/b&gt;");
    expect(html).not.toContain("<b>X</b>");
    expect(reportSubject(report)).toBe("Sales report Mon 21 Dec: 18% of December target");
  });
});

const collections: ReportCollections = {
  collectedToday: 45_000,
  collectedMonth: 1_820_000,
  outstanding: 9_640_000,
  overdue: 740_000,
  overdueSteps: 19,
  overdueAfterEvent: 120_000,
  dueNext7: 310_000,
  onTime: { pct: 62, onTime: 31, total: 50 },
  ageing: [
    { label: "1–7 days", amount: 150_000, count: 4 },
    { label: "8–30 days", amount: 420_000, count: 10 },
    { label: "31–60 days", amount: 170_000, count: 5 },
    { label: "Over 60 days", amount: 0, count: 0 },
  ],
  people: [
    { userId: "u-rishav", name: "Rishav Nahata", outstanding: 2_100_000, overdue: 190_000, overdueSteps: 3, dueNext30: 400_000, onTimePct: 80 },
    { userId: "u-nayana", name: "Nayana", outstanding: 6_000_000, overdue: 550_000, overdueSteps: 16, dueNext30: 900_000, onTimePct: 45 },
    { userId: null, name: null, outstanding: 1_540_000, overdue: 0, overdueSteps: 0, dueNext30: 0, onTimePct: null },
  ],
};

describe("daily sales report: collections", () => {
  it("sums up money in and money owed in one line", () => {
    expect(collectionsLine(collections)).toBe(
      "Collected today ₹45,000 · this month ₹18.2 L · Still to collect ₹96.4 L · Overdue ₹7.4 L (19 payments, ₹1.2 L after the event) · Due this week ₹3.1 L · Paid on time 62%",
    );
    const clean = { ...collections, overdue: 0, overdueSteps: 0, overdueAfterEvent: 0, onTime: { pct: null, onTime: 0, total: 0 } };
    expect(collectionsLine(clean)).toContain("Nothing overdue");
    expect(collectionsLine(clean)).toContain("Paid on time: nothing fell due in the last 90 days");
  });

  it("splits overdue money by age", () => {
    expect(ageingLine(collections)).toBe("Overdue by age: 1–7 days ₹1.5 L, 8–30 days ₹4.2 L, 31–60 days ₹1.7 L, Over 60 days ₹0");
    expect(ageingLine({ ...collections, overdueSteps: 0 })).toBeNull();
  });

  it("names each salesperson with overdue money, most first, by first name", () => {
    expect(collectionsAttention(collections)).toEqual([
      "Nayana: ₹5.5 L overdue on 16 payments",
      "Rishav: ₹1.9 L overdue on 3 payments",
    ]);
    expect(collectionsAttention({ ...collections, people: [{ ...collections.people[2], overdue: 10_000, overdueSteps: 1 }] })).toEqual([
      "No salesperson: ₹10,000 overdue on 1 payment",
    ]);
  });

  it("adds a Collections section between the people and the teams", () => {
    const html = reportEmailHtml({ ...report, collections }, "https://app.example.com");
    const at = (t: string) => html.indexOf(t);
    expect(at(">Collections<")).toBeGreaterThan(at("Needs attention"));
    expect(at(">Collections<")).toBeLessThan(at("Each team"));
    expect(html).toContain("Collected today ₹45,000 · this month ₹18.2 L");
    expect(html).toContain("Overdue by age: 1–7 days ₹1.5 L");
    expect(html).toContain("Overdue payments to chase");
    expect(html).toContain("Nayana: ₹5.5 L overdue on 16 payments");
    expect(html).toContain("No salesperson");
    for (const h of ["Salesperson", "Still to collect", "Overdue (payments)", "Due in 30 days", "Paid on time"]) expect(html).toContain(`>${h}<`);
    // The existing attention list is unchanged: overdue money is not in it.
    expect(needsAttention(report.people, 21).some((t) => t.includes("overdue on"))).toBe(false);
  });

  it("leaves the section out when collections could not be loaded", () => {
    const html = reportEmailHtml(report, "https://app.example.com");
    expect(html).not.toContain(">Collections<");
    expect(html).not.toContain("Still to collect");
    expect(html).toContain("Each team");
  });

  it("escapes salesperson names and carries no customer", () => {
    const html = reportEmailHtml(
      { ...report, collections: { ...collections, people: [{ ...collections.people[0], name: "<i>Y</i>" }] } },
      "https://app.example.com",
    );
    expect(html).toContain("&lt;i&gt;Y&lt;/i&gt;");
    expect(html).not.toContain("<i>Y</i>");
    // The type has no place for a customer: a stray field is not printed either.
    const leaky = { ...collections, people: [{ ...collections.people[0], customer: "Priya Sharma", phone: "9876543210" }] };
    const out = reportEmailHtml({ ...report, collections: leaky }, "https://app.example.com");
    expect(out).not.toContain("Priya");
    expect(out).not.toContain("9876543210");
  });

  it("does not change the WhatsApp values", () => {
    expect(reportWhatsAppParams({ ...report, collections })).toEqual(reportWhatsAppParams(report));
  });
});

describe("daily sales report: who sees whose collections", () => {
  const head = "u-head";
  it("a Sales Executive or Sales Head reader sees only their own row", () => {
    expect(collectionsViewer({ id: "u-nayana", role: "SALES_EXEC" }, head)).toBe("u-nayana");
    expect(collectionsViewer({ id: "u-rishav", role: "SALES_HEAD" }, head)).toBe("u-rishav");
  });

  it("the Head of Sales, other roles and unknown addresses see every row", () => {
    expect(collectionsViewer({ id: head, role: "SALES_HEAD" }, head)).toBeNull();
    expect(collectionsViewer({ id: head, role: "SALES_EXEC" }, head)).toBeNull();
    for (const role of ["SUPER_ADMIN", "ADMIN", "FINANCE", "HR_MANAGER", "OPERATIONS_HEAD", "STAFF"]) {
      expect(collectionsViewer({ id: "u-x", role }, head)).toBeNull();
    }
    expect(collectionsViewer(undefined, head)).toBeNull();
    expect(collectionsViewer(null, null)).toBeNull();
  });

  it("trims the collections rows to the reader, keeping company totals and the leaderboard", () => {
    const full = { ...report, collections };
    const mine = reportForViewer(full, "u-nayana");
    expect(mine.collections?.people.map((p) => p.name)).toEqual(["Nayana"]);
    expect(mine.collections?.outstanding).toBe(collections.outstanding);
    expect(mine.collections?.overdue).toBe(collections.overdue);
    expect(mine.people).toBe(full.people);
    // the shared report is not changed
    expect(full.collections.people).toHaveLength(3);

    const html = reportEmailHtml(mine, "https://app.example.com");
    expect(html).toContain("Still to collect ₹96.4 L");
    expect(html).toContain("Nayana: ₹5.5 L overdue on 16 payments");
    expect(html).toContain("the row below is yours only");
    expect(html).not.toContain("Rishav: ₹1.9 L overdue");
    expect(html).not.toContain("₹21 L");
    expect(html).not.toContain("No salesperson");
    // the leaderboard is the same as everyone else's
    const fullHtml = reportEmailHtml(full, "https://app.example.com");
    const board = (h: string) => h.slice(h.indexOf("leaderboard"), h.indexOf(">Collections<"));
    expect(board(html)).toBe(board(fullHtml));
  });

  it("a salesperson with nothing to collect gets the totals and no one else's row", () => {
    const html = reportEmailHtml(reportForViewer({ ...report, collections }, "u-new"), "https://app.example.com");
    expect(html).toContain("Nothing to collect on your bookings.");
    expect(html).not.toContain("Nayana: ₹5.5 L");
    expect(html).not.toContain("Rishav: ₹1.9 L");
  });

  it("everyone else gets the full version unchanged", () => {
    const full = { ...report, collections };
    expect(reportForViewer(full, null)).toBe(full);
    expect(reportEmailHtml(reportForViewer(full, null), "x")).toBe(reportEmailHtml(full, "x"));
    expect(reportEmailHtml(full, "x")).not.toContain("yours only");
    expect(reportForViewer(report, "u-nayana")).toBe(report);
  });
});

describe("daily sales report: not fixed for a week", () => {
  const fixList = [
    { name: "Rishav Nahata", count: 2, oldestDays: 9 },
    { name: "Nayana", count: 5, oldestDays: 12 },
  ];

  it("lists each person, most first, between collections and the teams, with a link", () => {
    const html = reportEmailHtml({ ...report, collections, fixList }, "https://app.example.com");
    const at = (t: string) => html.indexOf(t);
    expect(at("Not fixed for a week")).toBeGreaterThan(at(">Collections<"));
    expect(at("Not fixed for a week")).toBeLessThan(at("Each team"));
    expect(at(">Nayana<")).toBeLessThan(at(">Rishav Nahata<"));
    expect(html).toContain("12 days");
    expect(html).toContain('href="https://app.example.com/fix-list"');
    // the caption says exactly what the list counts: reminders, not the data's age
    expect(html).toContain("Reminded every morning for 7 days or more and still not fixed or marked correct.");
  });

  it("leaves the section out when it is absent or empty", () => {
    expect(reportEmailHtml(report, "x")).not.toContain("Not fixed for a week");
    expect(reportEmailHtml({ ...report, fixList: [] }, "x")).not.toContain("Not fixed for a week");
  });

  it("escapes names", () => {
    const html = reportEmailHtml({ ...report, fixList: [{ name: "<u>Z</u>", count: 1, oldestDays: 7 }] }, "x");
    expect(html).toContain("&lt;u&gt;Z&lt;/u&gt;");
    expect(html).not.toContain("<u>Z</u>");
  });

  it("is only in the full copy, never a salesperson's", () => {
    const full = { ...report, collections, fixList };
    expect(reportForViewer(full, null)).toBe(full);
    const mine = reportForViewer(full, "u-nayana");
    expect(mine.fixList).toBeUndefined();
    expect(reportEmailHtml(mine, "x")).not.toContain("Not fixed for a week");
    // without collections too
    const noColl = reportForViewer({ ...report, fixList }, "u-nayana");
    expect(noColl.fixList).toBeUndefined();
    expect(noColl.collections).toBeUndefined();
    // the shared report is not changed
    expect(full.fixList).toHaveLength(2);
  });

  it("does not change the WhatsApp values", () => {
    expect(reportWhatsAppParams({ ...report, fixList })).toEqual(reportWhatsAppParams(report));
  });
});
