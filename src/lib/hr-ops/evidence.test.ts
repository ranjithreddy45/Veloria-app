import { describe, expect, it } from "vitest";
import { checkEvidence, sniffMime } from "./evidence";

const b64 = (bytes: number[] | string) => Buffer.from(typeof bytes === "string" ? bytes : Uint8Array.from(bytes)).toString("base64");
const PDF = b64("%PDF-1.7\n1 0 obj\n");
const PNG = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const JPG = b64([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const HTML = b64("<html><script>alert(1)</script></html>");
const SVG = b64('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

describe("evidence files are judged by their bytes", () => {
  it("knows real files", () => {
    expect(sniffMime(PDF)).toBe("application/pdf");
    expect(sniffMime(PNG)).toBe("image/png");
    expect(sniffMime(JPG)).toBe("image/jpeg");
    expect(sniffMime(HTML)).toBeNull();
  });
  it("accepts a real PDF and image", () => {
    const r = checkEvidence([
      { fileName: "proof.pdf", mimeType: "application/pdf", data: `data:application/pdf;base64,${PDF}` },
      { fileName: "photo.png", mimeType: "image/png", data: `data:image/png;base64,${PNG}` },
    ]);
    expect(r.ok).toBe(true);
  });
  it("refuses HTML dressed as a PDF (the stored-XSS case)", () => {
    expect(checkEvidence([{ fileName: "x.pdf", mimeType: "application/pdf", data: `data:text/html;base64,${HTML}` }]).ok).toBe(false);
    expect(checkEvidence([{ fileName: "x.pdf", mimeType: "application/pdf", data: `data:application/pdf;base64,${HTML}` }]).ok).toBe(false);
  });
  it("refuses SVG and other types outright", () => {
    expect(checkEvidence([{ fileName: "x.svg", mimeType: "image/svg+xml", data: `data:image/svg+xml;base64,${SVG}` }]).ok).toBe(false);
  });
  it("refuses a mismatch between the declared type and the bytes", () => {
    expect(checkEvidence([{ fileName: "x.png", mimeType: "image/png", data: `data:image/png;base64,${JPG}` }]).ok).toBe(false);
  });
  it("refuses junk input shapes without throwing", () => {
    expect(checkEvidence(undefined).ok).toBe(false);
    expect(checkEvidence([{}]).ok).toBe(false);
    expect(checkEvidence([{ fileName: 5, mimeType: "application/pdf", data: "not a data url" }]).ok).toBe(false);
    expect(checkEvidence(Array(6).fill({ fileName: "a.pdf", mimeType: "application/pdf", data: `data:application/pdf;base64,${PDF}` })).ok).toBe(false);
  });
});
