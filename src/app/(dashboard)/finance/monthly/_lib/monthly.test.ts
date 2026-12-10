import { describe, expect, it } from "vitest";
import {
  billStatusLine,
  buildCsv,
  checkStatementFile,
  cleanFileName,
  csvBytesToText,
  csvCell,
  currentIstMonthKey,
  formatDayKey,
  formatRupees,
  istDayKeyOfInstant,
  istMonthRange,
  lastDayKeyOfMonth,
  missingStatementAccounts,
  monthLabel,
  monthTotals,
  paidUpTo,
  parseMonthKey,
  parseRupeeInput,
  payoutPaidDayKey,
  resolveMonthKey,
  runningBillStatus,
  shiftMonthKey,
  MAX_STATEMENT_BYTES,
} from "./monthly";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("month keys", () => {
  it("parses and rejects", () => {
    expect(parseMonthKey("2026-12")).toEqual({ year: 2026, month: 12 });
    expect(parseMonthKey("2026-13")).toBeNull();
    expect(parseMonthKey("2026-1")).toBeNull();
    expect(parseMonthKey("1999-05")).toBeNull();
    expect(parseMonthKey(undefined)).toBeNull();
  });

  it("current IST month flips at 00:00 IST, not UTC", () => {
    // 30 Nov 2026 18:29 UTC = 30 Nov 23:59 IST
    expect(currentIstMonthKey(new Date("2026-11-30T18:29:00Z"))).toBe("2026-11");
    // 30 Nov 2026 18:30 UTC = 1 Dec 00:00 IST
    expect(currentIstMonthKey(new Date("2026-11-30T18:30:00Z"))).toBe("2026-12");
  });

  it("shifts across years", () => {
    expect(shiftMonthKey("2026-12", 1)).toBe("2027-01");
    expect(shiftMonthKey("2027-01", -1)).toBe("2026-12");
    expect(shiftMonthKey("2026-03", -15)).toBe("2024-12");
  });

  it("labels", () => {
    expect(monthLabel("2026-12")).toBe("December 2026");
  });

  it("resolves the URL month, never into the future", () => {
    const now = new Date("2026-12-10T06:00:00Z");
    expect(resolveMonthKey("2026-10", now)).toBe("2026-10");
    expect(resolveMonthKey("2027-02", now)).toBe("2026-12");
    expect(resolveMonthKey("junk", now)).toBe("2026-12");
    expect(resolveMonthKey(undefined, now)).toBe("2026-12");
  });
});

describe("istMonthRange", () => {
  it("gives date-only and instant windows", () => {
    const r = istMonthRange("2026-12");
    expect(r.dateStart.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(r.dateEnd.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(r.instantStart.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(r.instantEnd.toISOString()).toBe("2026-12-31T18:30:00.000Z");
  });

  it("handles February in a leap year", () => {
    expect(lastDayKeyOfMonth("2028-02")).toBe("2028-02-29");
    expect(lastDayKeyOfMonth("2026-02")).toBe("2026-02-28");
  });

  it("throws on a bad key", () => {
    expect(() => istMonthRange("2026-00")).toThrow();
  });
});

describe("day keys", () => {
  it("instant → IST day", () => {
    expect(istDayKeyOfInstant(new Date("2026-12-01T20:00:00Z"))).toBe("2026-12-02");
    expect(istDayKeyOfInstant(new Date("2026-12-01T18:29:59Z"))).toBe("2026-12-01");
  });

  it("payout paid day prefers paidOn", () => {
    expect(payoutPaidDayKey({ paidOn: day("2026-12-05"), paidAt: new Date("2026-12-09T10:00:00Z") })).toBe("2026-12-05");
    expect(payoutPaidDayKey({ paidOn: null, paidAt: new Date("2026-11-30T19:00:00Z") })).toBe("2026-12-01");
    expect(payoutPaidDayKey({})).toBeNull();
  });

  it("formats a day key", () => {
    expect(formatDayKey("2026-12-05")).toBe("05 Dec 2026");
    expect(formatDayKey(null)).toBe("—");
  });
});

describe("money", () => {
  it("formats rupees with Indian grouping", () => {
    expect(formatRupees(125000)).toBe("₹1,25,000");
    expect(formatRupees(1250.5)).toBe("₹1,250.50");
    expect(formatRupees(-300)).toBe("-₹300");
  });

  it("parses typed rupee figures", () => {
    expect(parseRupeeInput("1,25,000.50")).toBe(125000.5);
    expect(parseRupeeInput("")).toBeUndefined();
    expect(parseRupeeInput(undefined)).toBeUndefined();
    expect(parseRupeeInput("abc")).toBeNull();
    expect(parseRupeeInput("-500")).toBe(-500);
    expect(parseRupeeInput(10.005)).toBe(10.01);
  });

  it("month totals", () => {
    expect(
      monthTotals({
        receipts: [{ amount: 100000 }, { amount: 50000.5 }],
        refunds: [{ amount: 10000 }],
        vendorPayments: [{ amount: 20000 }, { amount: 30000 }],
      }),
    ).toEqual({ moneyIn: 150000.5, refundsOut: 10000, vendorOut: 50000, net: 90000.5 });
  });
});

describe("runningBillStatus", () => {
  it("walks a ₹50,000 bill from partial to full in paid order", () => {
    const m = runningBillStatus({
      billAmount: 50000,
      payments: [
        // listed out of order on purpose
        { id: "b", amount: 30000, paidOn: day("2026-12-20") },
        { id: "a", amount: 20000, paidOn: day("2026-12-05") },
      ],
    });
    const a = m.get("a")!;
    const b = m.get("b")!;
    expect(a).toEqual({ amount: 50000, paid: 20000, outstanding: 30000, status: "PARTIAL" });
    expect(billStatusLine(a)).toBe("₹50,000 bill · ₹20,000 paid · ₹30,000 outstanding");
    expect(b.status).toBe("FULL");
    expect(billStatusLine(b)).toBe("Fully paid");
  });

  it("counts a netted advance as paid from the start", () => {
    const m = runningBillStatus({
      billAmount: 50000,
      nettedAdvance: 10000,
      payments: [{ id: "x", amount: 15000, paidOn: day("2026-12-05") }],
    });
    expect(m.get("x")).toEqual({ amount: 50000, paid: 25000, outstanding: 25000, status: "PARTIAL" });
  });

  it("orders same-day payments by the paid instant", () => {
    const m = runningBillStatus({
      billAmount: 1000,
      payments: [
        { id: "late", amount: 600, paidOn: day("2026-12-05"), paidAt: new Date("2026-12-05T10:00:00Z") },
        { id: "early", amount: 400, paidOn: day("2026-12-05"), paidAt: new Date("2026-12-05T05:00:00Z") },
      ],
    });
    expect(m.get("early")!.status).toBe("PARTIAL");
    expect(m.get("late")!.status).toBe("FULL");
  });

  it("marks cancelled bills and over-payment", () => {
    const c = runningBillStatus({ billAmount: 1000, cancelled: true, payments: [{ id: "p", amount: 500, paidOn: day("2026-12-01") }] });
    expect(billStatusLine(c.get("p")!)).toBe("Bill cancelled");
    const o = runningBillStatus({ billAmount: 1000, payments: [{ id: "p", amount: 1200, paidOn: day("2026-12-01") }] });
    expect(billStatusLine(o.get("p")!)).toBe("Fully paid (₹200 over the bill)");
  });

  it("paidUpTo counts only payments on or before the day", () => {
    const ps = [
      { id: "1", amount: 100, paidOn: day("2026-11-30") },
      { id: "2", amount: 200, paidOn: day("2026-12-31") },
      { id: "3", amount: 400, paidOn: day("2027-01-01") },
      { id: "4", amount: 800 },
    ];
    expect(paidUpTo(ps, "2026-12-31")).toBe(300);
  });
});

describe("checkStatementFile", () => {
  const enc = (s: string) => new TextEncoder().encode(s);

  it("accepts a real PDF whatever the browser said", () => {
    expect(checkStatementFile({ fileName: "hdfc.pdf", mime: "application/octet-stream", bytes: enc("%PDF-1.7 ...") })).toEqual({
      ok: true, kind: "pdf", contentType: "application/pdf",
    });
  });

  it("accepts CSV text and refuses binary named .csv", () => {
    expect(checkStatementFile({ fileName: "nov.csv", mime: "", bytes: enc("Date,Amount\n01/12/2026,100") })).toMatchObject({ ok: true, kind: "csv" });
    expect(checkStatementFile({ fileName: "nov.csv", mime: "text/csv", bytes: new Uint8Array([0x41, 0x00, 0x42]) })).toMatchObject({ ok: false });
  });

  it("accepts images and spreadsheets by signature", () => {
    expect(checkStatementFile({ fileName: "a.png", mime: "image/png", bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]) })).toMatchObject({ ok: true, kind: "image", contentType: "image/png" });
    expect(checkStatementFile({ fileName: "a.jpg", mime: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) })).toMatchObject({ ok: true, kind: "image" });
    expect(checkStatementFile({ fileName: "a.xlsx", mime: "", bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0]) })).toMatchObject({ ok: true, kind: "xlsx" });
    expect(checkStatementFile({ fileName: "a.zip", mime: "application/zip", bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0]) })).toMatchObject({ ok: false });
  });

  it("refuses other types, empty and oversized files", () => {
    expect(checkStatementFile({ fileName: "x.exe", mime: "application/x-msdownload", bytes: enc("MZ....") })).toMatchObject({ ok: false });
    expect(checkStatementFile({ fileName: "x.pdf", mime: "application/pdf", bytes: new Uint8Array() })).toMatchObject({ ok: false });
    const big = new Uint8Array(MAX_STATEMENT_BYTES + 1);
    big.set([0x25, 0x50, 0x44, 0x46]);
    expect(checkStatementFile({ fileName: "big.pdf", mime: "application/pdf", bytes: big })).toMatchObject({ ok: false });
  });

  it("decodes CSV bytes without the BOM", () => {
    expect(csvBytesToText(new Uint8Array([0xef, 0xbb, 0xbf, 0x41, 0x2c, 0x42]))).toBe("A,B");
  });

  it("cleans file names", () => {
    expect(cleanFileName("../../etc/passwd")).toBe(".._.._etc_passwd");
    expect(cleanFileName("")).toBe("statement");
  });
});

describe("missingStatementAccounts", () => {
  it("lists accounts with no statement", () => {
    const accts = [{ id: "a", name: "HDFC current" }, { id: "b", name: "ICICI" }];
    expect(missingStatementAccounts(accts, [{ bankAccountId: "b" }, { bankAccountId: null }])).toEqual([{ id: "a", name: "HDFC current" }]);
  });
});

describe("CSV", () => {
  it("quotes text, guards formulas, leaves numbers bare", () => {
    expect(csvCell('Ravi "Decor", Blr')).toBe('"Ravi ""Decor"", Blr"');
    expect(csvCell("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
    expect(csvCell(1234.567)).toBe("1234.57");
    expect(csvCell(null)).toBe("");
  });

  it("builds with BOM and CRLF", () => {
    const csv = buildCsv(["A", "B"], [["x", 1], [null, 2.5]]);
    expect(csv).toBe('﻿"A","B"\r\n"x",1\r\n,2.5\r\n');
  });
});
