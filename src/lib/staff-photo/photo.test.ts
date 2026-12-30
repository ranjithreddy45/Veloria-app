import { describe, it, expect } from "vitest";
import { clampCrop, cookieSafeImage, cropRect, isStaffPhotoUrl, sniffPhoto, staffPhotoUrl, startCrop } from "./photo";

describe("staff photo rules", () => {
  it("never lets a picture or a very long link into the sign-in cookie", () => {
    expect(cookieSafeImage("data:image/jpeg;base64,AAAA")).toBeNull();
    expect(cookieSafeImage("https://x/" + "a".repeat(600))).toBeNull();
    expect(cookieSafeImage(null)).toBeNull();
    expect(cookieSafeImage("https://lh3.googleusercontent.com/a/x")).toBe("https://lh3.googleusercontent.com/a/x");
    const url = staffPhotoUrl("cmxa0zw5g0abtehpk5a2htmoz", "0123456789abcdef");
    expect(cookieSafeImage(url)).toBe(url);
    expect(url.length).toBeLessThan(80);
    expect(isStaffPhotoUrl(url)).toBe(true);
    expect(isStaffPhotoUrl("https://example.com/me.jpg")).toBe(false);
  });

  it("reads the type from the bytes", () => {
    const pad = (b: number[]) => new Uint8Array([...b, ...Array(12).fill(0)]);
    expect(sniffPhoto(pad([0xff, 0xd8, 0xff]))).toBe("image/jpeg");
    expect(sniffPhoto(pad([0x89, 0x50, 0x4e, 0x47]))).toBe("image/png");
    expect(sniffPhoto(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffPhoto(new TextEncoder().encode("%PDF-1.7 aaaaaaaa"))).toBeNull();
  });

  it("keeps the cut-out square inside the photo however it is dragged", () => {
    for (const [w, h] of [[3000, 4000], [4000, 3000], [200, 200], [100, 2000]])
      for (const zoom of [1, 2.5, 4])
        for (const [x, y] of [[0, 0], [9999, -9999], [-9999, 9999]]) {
          const r = cropRect({ ...startCrop(w, h, 256), zoom, x, y });
          expect(r.sx).toBeGreaterThanOrEqual(-0.001);
          expect(r.sy).toBeGreaterThanOrEqual(-0.001);
          expect(r.sx + r.size).toBeLessThanOrEqual(w + 0.001);
          expect(r.sy + r.size).toBeLessThanOrEqual(h + 0.001);
          expect(r.size).toBeCloseTo(Math.min(w, h) / zoom, 3);
        }
  });

  it("starts a tall photo nearer the top, where the face is", () => {
    const r = cropRect(startCrop(3000, 4000, 256));
    expect(r.sy).toBeCloseTo(250, 0);
    expect(clampCrop(startCrop(3000, 4000, 256)).x).toBe(0);
  });
});
