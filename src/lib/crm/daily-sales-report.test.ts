import { describe, expect, it } from "vitest";
import {
  closeRate,
  highlights,
  needsAttention,
  pace,
  rankBadge,
  reportEmailHtml,
  reportSubject,
  reportWhatsAppParams,
  rupees,
  shortVenue,
  targetLine,
  waText,
  type DailySalesReport,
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
