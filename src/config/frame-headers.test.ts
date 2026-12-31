import { describe, expect, it } from "vitest";
// The matcher Next itself uses for `source` patterns.
import { pathToRegexp } from "next/dist/compiled/path-to-regexp";
import { FRAME_HEADER_RULES, FRAME_PROTECTED_SOURCE } from "@/config/frame-headers";
import nextConfig from "../../next.config";

const isProtected = (path: string) => pathToRegexp(FRAME_PROTECTED_SOURCE, [], { strict: true, sensitive: false, delimiter: "/" }).test(path);

describe("frame protection", () => {
  it("covers staff, customer, payment and sign-in pages, and look-alike addresses", () => {
    for (const path of ["/", "/sign-in", "/dashboard", "/leads/abc", "/settings/webforms", "/portal", "/pay/abc", "/q/abc", "/sign/abc", "/app", "/venue-portal", "/api/hr/payslip-documents/1", "/api/v10", "/forms", "/formal/x", "/widgets"]) {
      expect(isProtected(path), path).toBe(true);
    }
  });

  it("leaves out the forms made for other websites, and the push API that sends its own headers", () => {
    for (const path of ["/form/wedding-enquiry", "/form/a/b", "/widget", "/api/v1/docs", "/api/v1/push/leads"]) {
      expect(isProtected(path), path).toBe(false);
    }
  });

  it("is what the app sends: our own pages may frame it, nobody else", async () => {
    const config = typeof nextConfig === "function" ? await (nextConfig as () => Promise<{ headers?: () => Promise<unknown> }>)() : nextConfig;
    expect(await config.headers!()).toEqual(FRAME_HEADER_RULES);
    expect(FRAME_HEADER_RULES[0]!.headers).toEqual([
      { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
    ]);
  });
});
