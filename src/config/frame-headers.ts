// ============================================================
// Who may show our pages inside theirs
// ============================================================
//
// Without these headers any website can load the app in an invisible frame and
// trick a signed-in person into clicking things ("clickjacking"). vercel.json
// has them, but the app has run on our own server since it left Vercel, and
// nothing sent them there. next.config.ts sends them from here instead.
//
// "self", not "none": the app shows its own files in frames (the staff
// handbook, payment proofs).

import type { NextConfig } from "next";

type HeaderRule = Awaited<ReturnType<NonNullable<NextConfig["headers"]>>>[number];

/**
 * Every address except:
 *   /form/…  the public web forms, whose embed code (Settings › Webforms) puts
 *            them in a frame on other websites;
 *   /widget  the standalone booking form, made for the same use;
 *   /api/v1  sends its own, stricter headers (src/lib/push-api/http.ts).
 *
 * The enquiry form on our websites is a script (/embed/enquiry-form.js), not a
 * frame, so no rule here can stop it.
 */
export const FRAME_PROTECTED_SOURCE = "/((?!form(?:/|$)|widget(?:/|$)|api/v1(?:/|$)).*)";

export const FRAME_HEADER_RULES: HeaderRule[] = [
  {
    source: FRAME_PROTECTED_SOURCE,
    headers: [
      { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
      // The same rule for old browsers that do not know frame-ancestors.
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
    ],
  },
];
