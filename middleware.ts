import NextAuth from "next-auth";
import authConfig from "./auth.config";
import { NextResponse } from "next/server";
import { routePermission, hasPermission } from "@/lib/permissions";
import { INTERNAL_ROLES } from "@/lib/roles";
import { isDeniedForVenueScopedRole } from "@/lib/crm-denials/routes";
import { bdCrmClosedTo, isBdCrmPath } from "@/lib/acq/rbac";

/**
 * Use the edge-safe authConfig (no Prisma, no bcryptjs) for middleware.
 * The full auth.ts config is only used in Node.js server contexts.
 */
const { auth } = NextAuth(authConfig);

// Internal (staff) roles live in src/lib/roles.ts, shared with every
// server-side "is this staff?" check.

/**
 * Roles allowed to access the client portal.
 */
const PORTAL_ROLES = ["CLIENT", "SUPER_ADMIN", "ADMIN"] as const;

/**
 * Roles allowed to access the vendor portal.
 */
const VENDOR_PORTAL_ROLES = ["VENDOR", "SUPER_ADMIN", "ADMIN"] as const;

/**
 * Roles allowed into the venue-owner portal. Admins may preview it.
 */
const VENUE_PORTAL_ROLES = ["VENUE_OWNER", "SUPER_ADMIN", "ADMIN"] as const;

/**
 * Route prefixes that require internal roles.
 */
const INTERNAL_ROUTES = [
  "/dashboard",
  "/admin", // staff-only admin surfaces (e.g. /admin/draw). Public draw is /draw.
  "/chat", // internal team chat — any logged-in staff (no per-route permission)
  "/my-work",
  "/playbook", // how we work + its narration file (public/playbook/*.m4a): any staff
  "/fix-list", // CRM fix list — any staff; the page decides what each person sees
  "/recruitment",
  "/hr-ops", // HR accountability — access decided per record by HR-ops role grants
  "/concierge", // team inbox for customer-app conversations
  "/contacts",
  "/leads",
  "/pipeline",
  "/bookings",
  "/tasks",
  "/invoices",
  "/payments",
  "/finance",
  "/reports",
  "/quality",
  "/settings",
  "/notifications",
  "/quotes",
  "/quotations",
  "/availability",
  "/contracts",
  "/vendors",
  "/packages",
  "/pricing",
  "/menu",
  "/resources",
  "/inventory",
  "/staff",
  "/rentals",
  "/payouts",
  "/commissions",
  "/insurance",
  "/analytics",
  "/campaigns",
  "/referrals",
  "/loyalty",
  "/surveys",
  "/reviews",
  "/gallery",
  "/inquiries",
  "/performance",
  "/competitors",
  "/documents",
  "/whatsapp",
  "/approvals",
  "/crm",
  "/owners",
  "/bd",
  "/projects",
  "/marketing",
  "/feedback", // internal staff dashboard; PUBLIC review landing is /r/[token]
  "/franchise", // internal partner mgmt; PUBLIC white-label storefront is /s/[slug]
  "/accounts", // corporate-account farming dashboard (internal)
  "/site-visits", // site-visit booking staff dashboard; PUBLIC booking page is /visit/[token]
  // ------------------------------------------------------------------
  // PUBLIC customer-facing routes are intentionally NOT listed here and
  // therefore fall through the allowlist as public (mirroring /pay, /hold,
  // /s, /r). Do NOT add these to INTERNAL_ROUTES or customer features break:
  //   /q     -> self-serve quote share link (token-gated)
  //   /refer -> referral partner landing (token-gated); note this does NOT
  //             startsWith("/referrals"), so the internal /referrals gate is unaffected
  //   /visit -> public site-visit self-booking (token-gated)
  //   /v     -> public digital brochure (slug-gated)
  // ------------------------------------------------------------------
];

export default auth((req) => {
  const { nextUrl } = req;
  const pathname = nextUrl.pathname;
  const user = req.auth?.user;
  const role = user?.role;

  // A logged-OUT visitor (no session user: no cookie, or an old cookie that
  // no longer decrypts) is sent to sign in and brought back here afterwards.
  // A session that exists but lacks the right role (including a deactivated
  // user whose token was stripped) still gets /not-authorized: sending that
  // one to /sign-in would loop, because the sign-in page bounces signed-in
  // sessions back to the dashboard.
  const signInRedirect = () => {
    const signInUrl = new URL("/sign-in", nextUrl);
    signInUrl.searchParams.set("callbackUrl", pathname + nextUrl.search);
    return NextResponse.redirect(signInUrl);
  };

  // CRM venue scope: a venue-scoped role (Customer Relationship Manager) holds
  // dashboard:read / leads:read / bookings:read for its own venues, which
  // would otherwise open company-wide pages (sales dashboard, reports,
  // approvals, settings, ...). Those go back to its venue home. The explicit
  // list lives in src/lib/crm-denials/routes.ts; a no-op for every other role.
  if (user && isDeniedForVenueScopedRole(role, pathname)) {
    return NextResponse.redirect(new URL("/dashboard", nextUrl));
  }

  // Check if the route is an internal route
  const isInternalRoute = INTERNAL_ROUTES.some((route) =>
    pathname.startsWith(route)
  );

  // Check if the route is a portal route
  const isPortalRoute = pathname.startsWith("/portal");

  // Role-based access control for internal routes
  if (isInternalRoute) {
    if (!user) return signInRedirect();
    if (!role || !(INTERNAL_ROLES as readonly string[]).includes(role)) {
      return NextResponse.redirect(new URL("/not-authorized", nextUrl));
    }
    // BD CRM for admins only (BD_CRM_ADMINS_ONLY in feature-flags.ts). Checked
    // on the address itself, so neither an old session's permission list nor
    // a role override in Settings opens it. Never true for an admin.
    if (bdCrmClosedTo(role) && isBdCrmPath(pathname)) {
      return NextResponse.redirect(new URL("/not-authorized", nextUrl));
    }
    // Per-route permission enforcement. SUPER_ADMIN / ADMIN bypass everything;
    // every other role must hold the permission the route requires. Effective
    // (override-aware) permissions, when present on the session, win over the
    // static defaults; otherwise we fall back to the role's default matrix.
    if (role !== "SUPER_ADMIN" && role !== "ADMIN") {
      const required = routePermission(pathname);
      if (required) {
        // Role defaults are rebuilt here rather than carried in the cookie
        // (see bakePerms in auth.ts — the full list overflowed the request
        // header). Only overrides ride along, as a small add/remove delta.
        // `perms` is the legacy full list: still honoured so sessions issued
        // before this change keep working until they expire.
        const claims = user as
          | { perms?: string[]; permsAdd?: string[]; permsDel?: string[] }
          | undefined;
        let allowed: boolean;
        if (Array.isArray(claims?.perms)) {
          allowed = claims.perms.includes(required);
        } else {
          allowed = hasPermission(role, required);
          if (claims?.permsDel?.includes(required)) allowed = false;
          if (claims?.permsAdd?.includes(required)) allowed = true;
        }
        if (!allowed) {
          return NextResponse.redirect(new URL("/not-authorized", nextUrl));
        }
      }
    }
  }

  // Role-based access control for portal routes
  if (isPortalRoute) {
    // H4: a logged-OUT visitor should be sent to sign in (and returned here
    // afterwards), not to the staff-style /not-authorized page.
    if (!role) {
      const signInUrl = new URL("/sign-in", nextUrl);
      signInUrl.searchParams.set("callbackUrl", pathname + nextUrl.search);
      return NextResponse.redirect(signInUrl);
    }
    // Logged in but with a non-portal role → genuine authorization failure.
    if (!(PORTAL_ROLES as readonly string[]).includes(role)) {
      return NextResponse.redirect(new URL("/not-authorized", nextUrl));
    }
  }

  // Role-based access control for vendor portal routes
  const isVendorPortalRoute = pathname.startsWith("/vendor-portal");
  if (isVendorPortalRoute) {
    if (!user) return signInRedirect();
    if (!role || !(VENDOR_PORTAL_ROLES as readonly string[]).includes(role)) {
      return NextResponse.redirect(new URL("/not-authorized", nextUrl));
    }
  }

  // The customer app (/app) is for customers; a venue owner belongs in their portal.
  if (role === "VENUE_OWNER" && (pathname === "/app" || pathname.startsWith("/app/"))) {
    return NextResponse.redirect(new URL("/venue-portal", nextUrl));
  }

  // Role-based access control for the venue-owner portal
  const isVenuePortalRoute = pathname === "/venue-portal" || pathname.startsWith("/venue-portal/");
  if (isVenuePortalRoute) {
    if (!user) return signInRedirect();
    if (!role || !(VENUE_PORTAL_ROLES as readonly string[]).includes(role)) {
      return NextResponse.redirect(new URL("/not-authorized", nextUrl));
    }
  }

  return NextResponse.next();
});

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - api/auth (NextAuth API routes)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, sitemap.xml, robots.txt
     * - Public assets (images, svgs, etc.)
     */
    "/((?!api/auth|api/guest|api/widget|api/track|api/webforms|api/webhooks|api/meta|api/v1|api/ota|api/exports|form|_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|\\.well-known|.*\\.png$|.*\\.jpg$|.*\\.jpeg$|.*\\.gif$|.*\\.svg$|.*\\.ico$|.*\\.webp$).*)",
  ],
};
