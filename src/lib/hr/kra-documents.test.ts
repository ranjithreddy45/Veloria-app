import { describe, expect, it } from "vitest";
import {
  canRemoveKraDoc,
  checkKraDocFile,
  cleanKraFileName,
  currentKraFy,
  decideKraDocAccess,
  isValidKraPeriod,
  kraPeriodLabel,
  kraPeriodOptions,
  kraPeriodSortKey,
  KRA_DOC_MAX_BYTES,
} from "./kra-documents";

const base = { isStaff: true, hrRead: false, hrWrite: false, perfManage: false, isSelf: false, isReportingManager: false, isKraTeam: false };

describe("decideKraDocAccess", () => {
  it("an external login gets nothing, even linked to the employee", () => {
    expect(decideKraDocAccess({ ...base, isStaff: false, isSelf: true, hrWrite: true })).toEqual({ read: false, upload: false, manage: false });
  });
  it("HR writers manage everyone", () => {
    expect(decideKraDocAccess({ ...base, hrWrite: true })).toEqual({ read: true, upload: true, manage: true });
  });
  it("a KRA manager (Sales Head) reaches the sales team only, and removes only their own uploads", () => {
    expect(decideKraDocAccess({ ...base, perfManage: true, isKraTeam: true })).toEqual({ read: true, upload: true, manage: false });
    expect(decideKraDocAccess({ ...base, perfManage: true })).toEqual({ read: false, upload: false, manage: false });
  });
  it("HR readers only read", () => {
    expect(decideKraDocAccess({ ...base, hrRead: true })).toEqual({ read: true, upload: false, manage: false });
  });
  it("the employee and their reporting manager read and upload, but don't manage", () => {
    expect(decideKraDocAccess({ ...base, isSelf: true })).toEqual({ read: true, upload: true, manage: false });
    expect(decideKraDocAccess({ ...base, isReportingManager: true })).toEqual({ read: true, upload: true, manage: false });
  });
  it("a colleague sees nothing", () => {
    expect(decideKraDocAccess(base)).toEqual({ read: false, upload: false, manage: false });
  });
});

describe("canRemoveKraDoc", () => {
  it("managers remove anything; others only their own upload", () => {
    expect(canRemoveKraDoc({ read: true, upload: true, manage: true }, "hr", "boss")).toBe(true);
    expect(canRemoveKraDoc({ read: true, upload: true, manage: false }, "me", "me")).toBe(true);
    expect(canRemoveKraDoc({ read: true, upload: true, manage: false }, "hr", "me")).toBe(false);
    expect(canRemoveKraDoc({ read: false, upload: false, manage: false }, "me", "me")).toBe(false);
  });
});

describe("periods", () => {
  it("accepts a financial year or a month only", () => {
    for (const p of ["FY2026", "2026-04", "2026-12"]) expect(isValidKraPeriod(p)).toBe(true);
    for (const p of ["FY26", "2026-13", "2026-1", "", null, "FY1999"]) expect(isValidKraPeriod(p)).toBe(false);
  });
  it("labels them the Indian way", () => {
    expect(kraPeriodLabel("FY2026")).toBe("FY 2026-27");
    expect(kraPeriodLabel("FY2099")).toBe("FY 2099-00");
    expect(kraPeriodLabel("2026-12")).toBe("Dec 2026");
  });
  it("the financial year turns over on 1 April, India time", () => {
    expect(currentKraFy(new Date("2027-03-31T18:00:00Z"))).toBe("FY2026"); // 31 Mar 23:30 IST
    expect(currentKraFy(new Date("2027-03-31T18:31:00Z"))).toBe("FY2027"); // 1 Apr 00:01 IST
  });
  it("offers next/this/last FY then recent months", () => {
    const opts = kraPeriodOptions(new Date("2026-12-17T06:00:00Z")).map((o) => o.value);
    expect(opts.slice(0, 3)).toEqual(["FY2027", "FY2026", "FY2025"]);
    expect(opts[3]).toBe("2027-01");
    expect(opts[4]).toBe("2026-12");
    expect(opts).toHaveLength(16);
  });
  it("sorts a financial year with its April", () => {
    const sorted = ["2026-03", "FY2026", "2026-05", "2026-04"].sort((a, b) => kraPeriodSortKey(b).localeCompare(kraPeriodSortKey(a)));
    expect(sorted).toEqual(["2026-05", "FY2026", "2026-04", "2026-03"]);
  });
});

describe("checkKraDocFile", () => {
  const bytes = (sig: number[], n = 64) => Uint8Array.from([...sig, ...new Array(n).fill(0)]);
  it("reads the type from the bytes", () => {
    expect(checkKraDocFile("x.pdf", bytes([0x25, 0x50, 0x44, 0x46]))).toMatchObject({ ok: true, kind: "pdf" });
    expect(checkKraDocFile("x.png", bytes([0x89, 0x50, 0x4e, 0x47]))).toMatchObject({ ok: true, kind: "png" });
    expect(checkKraDocFile("scan.JPG", bytes([0xff, 0xd8, 0xff]))).toMatchObject({ ok: true, kind: "jpeg" });
    expect(checkKraDocFile("kra.xlsx", bytes([0x50, 0x4b, 0x03, 0x04]))).toMatchObject({ ok: true, kind: "xlsx" });
    expect(checkKraDocFile("kra.docx", bytes([0x50, 0x4b, 0x03, 0x04]))).toMatchObject({ ok: true, kind: "docx" });
    expect(checkKraDocFile("old.xls", bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toMatchObject({ ok: true, kind: "xls" });
    // A password-protected .xlsx is saved in the old container.
    expect(checkKraDocFile("locked.xlsx", bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toMatchObject({ ok: true, kind: "xlsx" });
  });
  it("refuses a renamed file, an unknown zip, empty and oversized files", () => {
    expect(checkKraDocFile("evil.pdf", bytes([0x4d, 0x5a])).ok).toBe(false); // an .exe called .pdf
    expect(checkKraDocFile("archive.zip", bytes([0x50, 0x4b, 0x03, 0x04])).ok).toBe(false);
    expect(checkKraDocFile("x.pdf", new Uint8Array()).ok).toBe(false);
    expect(checkKraDocFile("x.pdf", new Uint8Array(KRA_DOC_MAX_BYTES + 1)).ok).toBe(false);
  });
});

describe("cleanKraFileName", () => {
  it("keeps the name, drops paths and odd characters", () => {
    expect(cleanKraFileName("C:\\Users\\a\\KRA sheet (v2).pdf")).toBe("KRA sheet (v2).pdf");
    expect(cleanKraFileName('a"b;.pdf')).toBe("a_b_.pdf");
    expect(cleanKraFileName("")).toBe("document");
    const long = cleanKraFileName(`${"KRA ".repeat(60)}final.xlsx`);
    expect(long.length).toBe(150);
    expect(long.endsWith(".xlsx")).toBe(true);
  });
});
