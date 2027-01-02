"use server";

import { auth } from "@/../auth";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { Prisma, type UserRole } from "@prisma/client";
import { hasPermission, ROLE_PERMISSIONS } from "@/lib/permissions";
import {
  withinRadius, ipAllowed, clientIpFromHeaders,
  isValidCoord, isTrustedAccuracy, MAX_TRUSTED_ACCURACY_M,
  evaluateGeofenceMulti, type GeofenceSite,
} from "@/lib/hr/geo";
import { isSafeReceiptUrl } from "@/lib/sales/receipt";
import { FULL_DAY_MINUTES, HALF_DAY_MINUTES } from "@/lib/hr/constants";
import { WEEK_OFF_PLAN_AHEAD_DAYS } from "@/lib/hr/work-week";
import { weekOffLimitError } from "@/lib/hr/server/week-off-limit";
import {
  REGULARIZATION_LEAVE_CODES, parseRegularizationOption, istWallToUtc, resolveOvernight,
  applyAttendanceRegularization,
} from "@/lib/hr/regularization";
import { pickPunchDay, punchDates } from "@/lib/hr/punch-day";
import { sendEmail } from "@/lib/email";
import { emailPrefEnabled, ATTENDANCE_PUNCH_PREF } from "@/lib/notification-pref";
import {
  isPunchPhoto, photoHash, signPunchToken, verifyPunchToken, decideGuardedPunch,
  mayDecideAttendance, overCorrectionLimit, monthWindow, MIN_AWAY_REASON,
} from "@/lib/hr/attendance-guard";
import {
  punchGuardFor, attendanceGuardOn, isManagementUser, isAttendanceApproverUser,
  correctionsPerMonth, punchSecret,
} from "@/lib/hr/server/attendance-guard";

type Result<T> = { success: true; data: T } | { success: false; error: string };

async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) return null;
  return session.user as { id: string; role?: string; name?: string | null };
}
function can(role: string | undefined, perm: string) {
  return !!role && hasPermission(role, perm);
}
async function myEmployee(userId: string) {
  return prisma.employee.findFirst({
    where: { userId, deletedAt: null },
    select: {
      id: true, firstName: true, lastName: true, reportingManagerId: true, legalEntityId: true,
      siteIds: true, attendanceAllSites: true, siteId: true,
    },
  });
}

/** Resolve the ACTIVE attendance sites an employee may punch from:
 * attendanceAllSites → every active site; else the union of siteIds + legacy siteId. */
async function resolveAssignedSites(emp: {
  siteIds: string[]; attendanceAllSites: boolean; siteId: string | null;
}): Promise<GeofenceSite[]> {
  if (emp.attendanceAllSites) {
    return prisma.attendanceSite.findMany({ where: { isActive: true }, select: GEOFENCE_SELECT });
  }
  const ids = Array.from(new Set([...(emp.siteIds ?? []), ...(emp.siteId ? [emp.siteId] : [])]));
  if (ids.length === 0) return [];
  return prisma.attendanceSite.findMany({ where: { id: { in: ids }, isActive: true }, select: GEOFENCE_SELECT });
}
const GEOFENCE_SELECT = { id: true, name: true, lat: true, lng: true, radiusMeters: true, allowedIps: true, allowWfh: true } as const;
/** The day and record a punch made now acts on (rules in lib/hr/punch-day). */
async function loadPunchDay(employeeId: string) {
  const now = new Date();
  const rows = await prisma.attendanceRecord.findMany({
    where: { employeeId, date: { in: punchDates(now) } }, omit: PUNCH_PRIVATE_FIELDS,
  });
  return pickPunchDay(now, rows);
}

/** Format an instant as IST (fixed +5:30) clock time, e.g. "3:42 PM". */
function istTime(d: Date): string {
  return d.toLocaleTimeString("en-IN", {
    hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata",
  });
}

/** Roles that carry the hr:admin permission — used to resolve HR cc recipients. */
const HR_ADMIN_ROLES = Object.keys(ROLE_PERMISSIONS).filter((r) =>
  (ROLE_PERMISSIONS[r] ?? []).includes("hr:admin")
);

/**
 * Best-effort punch notification: email the employee's reporting manager,
 * cc all resolvable HR admins. Never throws — callers must not await-fail on it.
 */
async function notifyPunch(args: {
  employeeName: string; reportingManagerId: string | null;
  visitType: "OFFICE" | "FIELD" | "CLIENT"; locationVerified: boolean | null;
  flagged: boolean; flagReason: string | null; siteName: string | null; at: Date;
}): Promise<void> {
  try {
    if (!args.reportingManagerId) return; // no manager → nothing to notify
    const [manager, hrEmployees] = await Promise.all([
      prisma.employee.findUnique({
        where: { id: args.reportingManagerId },
        select: { workEmail: true, user: { select: { notificationPreferences: true } } },
      }),
      prisma.employee.findMany({
        where: { deletedAt: null, workEmail: { not: null }, user: { role: { in: HR_ADMIN_ROLES as UserRole[] } } },
        select: { workEmail: true, user: { select: { notificationPreferences: true } } },
      }),
    ]);
    // Anyone who switched "Employee Punch-ins" off in Settings → Notifications
    // is left out, as the manager or as a cc.
    const wants = (e: { user: { notificationPreferences: unknown } | null } | null) =>
      emailPrefEnabled(e?.user?.notificationPreferences, ATTENDANCE_PUNCH_PREF);
    const managerEmail = manager?.workEmail?.trim();
    if (!managerEmail) return; // manager has no work email → skip (best-effort)
    const hrEmails = hrEmployees
      .filter(wants)
      .map((e) => e.workEmail?.trim())
      .filter((e): e is string => !!e && e !== managerEmail);
    // The manager is the addressee unless they opted out; then the first HR
    // admin who still wants it is, and the rest stay on cc.
    const recipients = Array.from(new Set([...(wants(manager) ? [managerEmail] : []), ...hrEmails]));
    if (recipients.length === 0) return;
    const [to, ...cc] = recipients;

    const statusLine = args.flagged
      ? `⚠️ Flagged — ${args.flagReason ?? "needs review"}`
      : args.visitType === "CLIENT"
        ? "Client visit (no geo-tag required)"
        : args.locationVerified
          ? `✓ Location match verified${args.siteName ? ` — ${args.siteName}` : ""}`
          : "Not location-verified";

    const html = `
      <div style="font-family:system-ui,sans-serif;font-size:14px;color:#111;line-height:1.5">
        <p><strong>${args.employeeName}</strong> punched in.</p>
        <table style="border-collapse:collapse;font-size:13px">
          <tr><td style="padding:2px 12px 2px 0;color:#666">Time (IST)</td><td>${istTime(args.at)}</td></tr>
          <tr><td style="padding:2px 12px 2px 0;color:#666">Visit type</td><td>${args.visitType}</td></tr>
          <tr><td style="padding:2px 12px 2px 0;color:#666">Status</td><td>${statusLine}</td></tr>
        </table>
        <p style="margin-top:16px;font-size:12px;color:#888">Don't need these? Turn off "Employee Punch-ins" in
          <a href="${(process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://app.theveloriagrand.com")}/settings/notifications" style="color:#006742">your notification settings</a>.</p>
      </div>`;

    await sendEmail({
      to,
      cc: cc.length ? cc : undefined, // HR looped in as a real cc header
      subject: `Attendance • ${args.employeeName} punched in (${args.visitType})`,
      html,
    });
  } catch (err) {
    console.error("[ATTENDANCE_NOTIFY_ERROR]", err);
  }
}

// ============================================================
// Sites (admin)
// ============================================================
export async function getAttendanceSites() {
  const u = await requireUser();
  if (!can(u?.role, "hr:read")) return [];
  return prisma.attendanceSite.findMany({ orderBy: { name: "asc" } });
}

export interface SiteInput {
  id?: string; name: string; legalEntityId?: string; lat?: number; lng?: number;
  radiusMeters?: number; allowedIps?: string; allowWfh?: boolean; isActive?: boolean;
}

export async function upsertAttendanceSite(input: SiteInput): Promise<Result<{ id: string }>> {
  const u = await requireUser();
  if (!can(u?.role, "hr:admin")) return { success: false, error: "Not authorized." };
  if (!input.name?.trim()) return { success: false, error: "Site name is required." };

  const data = {
    name: input.name.trim(),
    legalEntityId: input.legalEntityId || null,
    lat: input.lat ?? null,
    lng: input.lng ?? null,
    radiusMeters: input.radiusMeters ?? 200,
    allowedIps: input.allowedIps?.trim() || null,
    allowWfh: input.allowWfh ?? true,
    isActive: input.isActive ?? true,
  };
  const rec = input.id
    ? await prisma.attendanceSite.update({ where: { id: input.id }, data })
    : await prisma.attendanceSite.create({ data });
  revalidatePath("/people/attendance/sites");
  return { success: true, data: { id: rec.id } };
}

// ============================================================
// Check-in / Check-out
// ============================================================
// ============================================================
// Geo evaluation — the single source of truth for BOTH punches.
// ------------------------------------------------------------
// Coordinates arrive from the browser, so they are untrusted input:
//   * validate range/finiteness (and reject 0,0 "Null Island"),
//   * refuse to trust a radius match from a coarse GPS fix (a ±5km wifi fix
//     lands inside a 200m radius by luck),
//   * a punch claiming OFFICE that lands off-site is a discrepancy → flag it,
//     rather than silently downgrading it to WFH.
// This can never be spoof-proof on the web (devtools can feed any coordinate);
// the goal is to make a bad punch VISIBLE (unverified / flagged) rather than
// to pretend it is proof.
// ============================================================

/** Max selfie payload (~1.4MB of base64 ≈ a 1MB JPEG). Keeps the row sane. */
const MAX_SELFIE_CHARS = 1_400_000;

/**
 * A selfie is untrusted client input. Accept only an https URL or an image
 * data-URL (the app's established upload pattern), and cap the size — this
 * blocks `javascript:` / `data:text/html` payloads and DB-bloating uploads.
 */
function safeSelfie(url: string | undefined | null): string | null {
  const v = (url ?? "").trim();
  if (!v) return null;
  if (v.length > MAX_SELFIE_CHARS) return null;
  if (!isSafeReceiptUrl(v)) return null;
  return v;
}

interface GeoInput {
  lat?: number;
  lng?: number;
  accuracyM?: number;
  visitType: "OFFICE" | "FIELD" | "CLIENT";
  ip: string | null;
}

interface GeoVerdict {
  matchedSite: { id: string; name: string } | null;
  verified: boolean | null; // true = inside a radius with a trusted fix
  flagged: boolean;
  flagReason: string | null;
  wfh: boolean; // caller may downgrade status to WFH
}

/** The employee's site assignment, as selected by myEmployee(). */
type EmpAssignment = { siteIds: string[]; attendanceAllSites: boolean; siteId: string | null } | null;

async function evaluateGeo({ lat, lng, accuracyM, visitType, ip }: GeoInput, assignment: EmpAssignment = null): Promise<GeoVerdict> {
  const none: GeoVerdict = { matchedSite: null, verified: null, flagged: false, flagReason: null, wfh: false };

  // A client visit is off-site by definition — no geo-tag required.
  if (visitType === "CLIENT") return none;

  // Employee has assigned site(s) → validate against ANY of them via the pure,
  // unit-tested multi-site rule. Only ENFORCEABLE sites count (a geofence or an IP
  // allow-list); if the assignment resolves to none enforceable, fall through to the
  // org-wide any-site match below (non-regressive).
  if (assignment) {
    const assigned = await resolveAssignedSites(assignment);
    const enforceable = assigned.filter((s) => (s.lat != null && s.lng != null) || (s.allowedIps && s.allowedIps.trim()));
    if (enforceable.length > 0) {
      return evaluateGeofenceMulti(enforceable, { lat, lng, accuracyM, visitType, ip });
    }
  }

  const sites = await prisma.attendanceSite.findMany({ where: { isActive: true } });
  const geoSites = sites.filter((s) => s.lat != null && s.lng != null);

  // Nothing to verify against. The muster shows a "location verification is OFF"
  // banner for exactly this state, so don't flag every punch in the org.
  if (geoSites.length === 0) return none;

  // Untrusted or absent coordinates → never claim verification.
  if (!isValidCoord(lat, lng)) {
    return { ...none, verified: false, flagged: true, flagReason: "No valid location captured for this punch" };
  }

  // A coarse fix cannot substantiate a radius match.
  if (!isTrustedAccuracy(accuracyM)) {
    const acc = accuracyM == null ? "unknown" : `±${Math.round(accuracyM)}m`;
    return {
      ...none,
      verified: false, flagged: true,
      flagReason: `GPS accuracy ${acc} is too coarse to verify (needs ≤${MAX_TRUSTED_ACCURACY_M}m)`,
    };
  }

  const hit = geoSites.find((s) => withinRadius(lat!, lng!, s.lat!, s.lng!, s.radiusMeters)) ?? null;

  if (hit) {
    const matchedSite = { id: hit.id, name: hit.name };
    if (!ipAllowed(ip, hit.allowedIps)) {
      // On-site GPS but off an allowed network — PREFER FLAG OVER BLOCK so a
      // physically-present employee is never locked out; HR reviews the flag.
      return { matchedSite, verified: false, flagged: true, flagReason: "On-site but network not on the allow-list — needs review", wfh: false };
    }
    return { matchedSite, verified: true, flagged: false, flagReason: null, wfh: false };
  }

  // Off-site, with a trusted fix.
  if (visitType === "FIELD") {
    // Field work is off-site by nature — record it unverified, but don't flag.
    return { ...none, verified: false };
  }

  // visitType === "OFFICE" but they are not at any office.
  // The WFH escape hatch applies only when EVERY active site permits it (the old
  // `some()` meant one permissive site disabled flagging for the whole org).
  if (sites.every((s) => s.allowWfh)) {
    return { ...none, verified: false, flagged: true, flagReason: "Off-site check-in recorded as WFH", wfh: true };
  }
  return { ...none, verified: false, flagged: true, flagReason: "Location outside every site radius" };
}

// ============================================================
// Photo + location punch (attendance_guard switch). A live photo and an
// on-site location are required; away from the office needs a reason and a
// manager's approval. The server's clock is the punch time.
// ============================================================

/** Opens a punch: says whether photo + location is required and hands the
 *  camera a short-lived token carrying the server's time for the photo stamp. */
export async function startPunch(): Promise<Result<{ guard: boolean; token: string | null; serverNowMs: number; name: string; minAwayReason: number }>> {
  const u = await requireUser();
  if (!u?.id) return { success: false, error: "Not signed in." };
  const emp = await myEmployee(u.id);
  if (!emp) return { success: false, error: "Your account isn't linked to an employee record yet." };
  const guard = await punchGuardFor(emp.id);
  const now = Date.now();
  return {
    success: true,
    data: {
      guard, serverNowMs: now, minAwayReason: MIN_AWAY_REASON,
      token: guard ? signPunchToken(punchSecret(), u.id, now) : null,
      name: `${emp.firstName} ${emp.lastName}`.trim(),
    },
  };
}

type GuardInput = { lat?: number; lng?: number; accuracyM?: number; selfieUrl?: string; token?: string; deviceId?: string; awayReason?: string };
type GuardOk = {
  photo: string; hash: string; deviceId: string | null;
  verdict: GeoVerdict; away: { awayReason: string; flagReason: string } | null;
  extraFlags: string[];
};
type GuardErr = { success: false; error: string; code?: string; why?: string };

const cleanDeviceId = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9-]{8,64}$/.test(v) ? v : null);

async function guardedPunchChecks(
  kind: "IN" | "OUT", userId: string, emp: { id: string; siteIds: string[]; attendanceAllSites: boolean; siteId: string | null },
  date: Date, input: GuardInput, ip: string | null, alreadyAway: boolean,
): Promise<GuardOk | GuardErr> {
  const t = verifyPunchToken(punchSecret(), userId, input.token, Date.now());
  if (!t.ok) return { success: false, error: t.error, code: "STALE" };
  const hasPhoto = isPunchPhoto(input.selfieUrl);
  const verdict = await evaluateGeo(
    { lat: input.lat, lng: input.lng, accuracyM: input.accuracyM, visitType: "OFFICE", ip },
    { siteIds: emp.siteIds, attendanceAllSites: emp.attendanceAllSites, siteId: emp.siteId },
  );
  const d = decideGuardedPunch({
    hasPhoto, kind,
    geo: { hasCoords: isValidCoord(input.lat, input.lng), verified: verdict.verified, reason: verdict.flagReason, siteName: verdict.matchedSite?.name ?? null },
    // Checked in away with a reason already: the check-out reuses it.
    awayReason: input.awayReason ?? (alreadyAway ? "Same as the check-in reason" : null),
  });
  if (!d.ok) return { success: false, error: d.error, code: d.code, why: d.why };

  const photo = input.selfieUrl as string;
  const hash = photoHash(photo);
  const since = new Date(date.getTime() - 120 * 86_400_000);
  const reused = await prisma.attendanceRecord.findFirst({
    where: { date: { gte: since }, OR: [{ checkInPhotoHash: hash }, { checkOutPhotoHash: hash }] },
    select: { id: true },
  });
  if (reused) return { success: false, error: "This photo was already used for a punch. Take a new one.", code: "PHOTO_REUSED" };

  const deviceId = cleanDeviceId(input.deviceId);
  const extraFlags: string[] = [];
  if (deviceId) {
    const others = await prisma.attendanceRecord.findMany({
      where: {
        date, employeeId: { not: emp.id },
        OR: [{ checkInDeviceId: deviceId }, { checkOutDeviceId: deviceId }],
      },
      select: { employee: { select: { firstName: true, lastName: true } } },
      take: 3,
    });
    if (others.length) {
      const names = others.map((o) => `${o.employee.firstName} ${o.employee.lastName}`.trim()).join(", ");
      extraFlags.push(`${kind === "IN" ? "" : "Check-out: "}same phone or computer also punched for ${names} today`);
    }
  }
  return { photo, hash, deviceId, verdict, away: d.mode === "AWAY" ? { awayReason: d.awayReason, flagReason: d.flagReason } : null, extraFlags };
}

export async function checkIn(input: {
  lat?: number; lng?: number; accuracyM?: number; selfieUrl?: string;
  visitType?: "OFFICE" | "FIELD" | "CLIENT";
  token?: string; deviceId?: string; awayReason?: string;
}): Promise<Result<{ status: string; siteName: string | null; visitType: string; locationVerified: boolean | null; flagged: boolean; awayPending?: boolean }> | GuardErr> {
  const u = await requireUser();
  if (!u?.id) return { success: false, error: "Not signed in." };
  const emp = await myEmployee(u.id);
  if (!emp) return { success: false, error: "Your account isn't linked to an employee record yet." };

  const visitType: "OFFICE" | "FIELD" | "CLIENT" = input.visitType ?? "OFFICE";

  const { date, rec: existing, fromYesterday } = await loadPunchDay(emp.id);
  if (fromYesterday) return { success: false, error: "You're still checked in from yesterday. Check out first, then check in." };
  if (existing?.checkInAt) return { success: false, error: "You've already checked in today." };
  // A day given away through an approved leave / week-off regularization can't
  // also be worked, or payroll counts it as present AND paid leave. Keyed on the
  // regularization (not the record status) so a muster WEEKEND mark doesn't block
  // legitimate weekend work.
  const offViaRegn = await prisma.regularization.findFirst({
    where: { employeeId: emp.id, date, status: "APPROVED", requestedStatus: { in: ["ON_LEAVE", "WEEKEND"] } },
    select: { requestedStatus: true },
  });
  if (offViaRegn)
    return { success: false, error: `Today is marked as ${offViaRegn.requestedStatus === "WEEKEND" ? "your week off" : "leave"}. If you're working, undo it under My regularization requests first, then check in.` };

  // Resolve client IP.
  const h = await headers();
  const ip = clientIpFromHeaders(h.get("x-forwarded-for"), h.get("x-real-ip"));

  if (await punchGuardFor(emp.id)) {
    const g = await guardedPunchChecks("IN", u.id, emp, date, input, ip, false);
    if ("success" in g) return g;
    const reasons = [g.away?.flagReason, ...g.extraFlags].filter(Boolean) as string[];
    const flagged = reasons.length > 0;
    const now = new Date();
    const lat = input.lat!, lng = input.lng!;
    const accuracyM = Number.isFinite(input.accuracyM as number) ? (input.accuracyM as number) : null;
    const data = {
      checkInAt: now, checkInLat: lat, checkInLng: lng, checkInIp: ip, checkInAccuracyM: accuracyM,
      siteId: g.verdict.matchedSite?.id ?? null, status: "PRESENT" as const,
      visitType: g.away ? "FIELD" : "OFFICE", locationVerified: g.away ? false : true,
      flagged, flagReason: flagged ? reasons.join(" · ") : null,
      selfieUrl: g.photo, checkInPhotoHash: g.hash, checkInDeviceId: g.deviceId,
      awayReason: g.away?.awayReason ?? null, awayStatus: g.away ? "PENDING" : null,
    };
    const rec = await prisma.attendanceRecord.upsert({
      where: { employeeId_date: { employeeId: emp.id, date } },
      create: { employeeId: emp.id, date, source: "WEB", ...data },
      update: data,
    });
    await prisma.activityLog.create({
      data: { action: "ATTENDANCE_CHECK_IN", entityType: "ATTENDANCE", entityId: rec.id, userId: u.id, changes: { guarded: true, away: !!g.away, flagged, deviceId: g.deviceId } },
    });
    void notifyPunch({
      employeeName: `${emp.firstName} ${emp.lastName}`.trim(), reportingManagerId: emp.reportingManagerId,
      visitType: g.away ? "FIELD" : "OFFICE", locationVerified: !g.away, flagged, flagReason: data.flagReason,
      siteName: g.verdict.matchedSite?.name ?? null, at: now,
    });
    revalidatePath("/people/attendance");
    revalidatePath("/me/attendance");
    revalidatePath("/people/attendance/flagged");
    return { success: true, data: { status: "PRESENT", siteName: g.verdict.matchedSite?.name ?? null, visitType: data.visitType, locationVerified: data.locationVerified, flagged, awayPending: !!g.away } };
  }

  const verdict = await evaluateGeo({ lat: input.lat, lng: input.lng, accuracyM: input.accuracyM, visitType, ip }, { siteIds: emp.siteIds, attendanceAllSites: emp.attendanceAllSites, siteId: emp.siteId });
  const { matchedSite, verified: locationVerified, flagged, flagReason } = verdict;
  const status: "PRESENT" | "WFH" = verdict.wfh ? "WFH" : "PRESENT";

  // Only persist coordinates that passed validation — never store junk/spoofed
  // sentinels like (0,0) that would later read as a real position.
  const okCoords = isValidCoord(input.lat, input.lng);
  const lat = okCoords ? input.lat! : null;
  const lng = okCoords ? input.lng! : null;
  const accuracyM = Number.isFinite(input.accuracyM as number) ? (input.accuracyM as number) : null;
  const selfieUrl = safeSelfie(input.selfieUrl);

  const now = new Date();
  const rec = await prisma.attendanceRecord.upsert({
    where: { employeeId_date: { employeeId: emp.id, date } },
    create: {
      employeeId: emp.id, date, checkInAt: now,
      checkInLat: lat, checkInLng: lng, checkInIp: ip, checkInAccuracyM: accuracyM,
      siteId: matchedSite?.id ?? null, source: "WEB", status, selfieUrl,
      visitType, locationVerified, flagged, flagReason,
    },
    update: {
      checkInAt: now, checkInLat: lat, checkInLng: lng, checkInIp: ip, checkInAccuracyM: accuracyM,
      siteId: matchedSite?.id ?? null, status, visitType, locationVerified, flagged, flagReason,
      ...(selfieUrl ? { selfieUrl } : {}),
    },
  });
  await prisma.activityLog.create({
    data: { action: "ATTENDANCE_CHECK_IN", entityType: "ATTENDANCE", entityId: rec.id, userId: u.id, changes: { status, visitType, locationVerified, flagged } },
  });

  // Best-effort notification — fire-and-forget so email latency never delays
  // the check-in response (notifyPunch already swallows its own errors).
  void notifyPunch({
    employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
    reportingManagerId: emp.reportingManagerId,
    visitType, locationVerified, flagged, flagReason,
    siteName: matchedSite?.name ?? null, at: now,
  });

  revalidatePath("/people/attendance");
  return { success: true, data: { status, siteName: matchedSite?.name ?? null, visitType, locationVerified, flagged } };
}

export async function checkOut(input: {
  lat?: number; lng?: number; accuracyM?: number; selfieUrl?: string;
  token?: string; deviceId?: string; awayReason?: string;
} = {}): Promise<Result<{ workedMinutes: number; status: string; locationVerified: boolean | null; flagged: boolean; awayPending?: boolean }> | GuardErr> {
  const u = await requireUser();
  if (!u?.id) return { success: false, error: "Not signed in." };
  const emp = await myEmployee(u.id);
  if (!emp) return { success: false, error: "No employee record." };

  const { date, rec } = await loadPunchDay(emp.id);
  if (!rec?.checkInAt) return { success: false, error: "You haven't checked in today." };
  if (rec.checkOutAt) return { success: false, error: "You've already checked out today." };

  const h = await headers();
  const ip = clientIpFromHeaders(h.get("x-forwarded-for"), h.get("x-real-ip"));

  if (await punchGuardFor(emp.id)) {
    const g = await guardedPunchChecks("OUT", u.id, emp, date, input, ip, !!rec.awayReason);
    if ("success" in g) return g;
    const now = new Date();
    const workedMinutes = Math.max(0, Math.round((now.getTime() - rec.checkInAt.getTime()) / 60000));
    let status = rec.status;
    if (rec.status !== "WFH" && workedMinutes < HALF_DAY_MINUTES) status = "HALF_DAY";
    const newReasons = [g.away && !rec.awayReason ? g.away.flagReason : g.away ? "Check-out: away from office" : null, ...g.extraFlags].filter(Boolean) as string[];
    // A flag raised at check-in survives; a new one is added to it.
    const flagged = rec.flagged || newReasons.length > 0;
    const flagReason = [rec.flagged ? rec.flagReason : null, ...newReasons].filter(Boolean).join(" · ") || null;
    // Away at check-out (and not already decided as away): the day waits for approval.
    const awayStatus = g.away && rec.awayStatus !== "REJECTED" ? "PENDING" : rec.awayStatus;
    await prisma.attendanceRecord.update({
      where: { id: rec.id },
      data: {
        checkOutAt: now, workedMinutes, status,
        checkOutLat: input.lat!, checkOutLng: input.lng!, checkOutIp: ip,
        checkOutAccuracyM: Number.isFinite(input.accuracyM as number) ? (input.accuracyM as number) : null,
        checkOutSiteId: g.verdict.matchedSite?.id ?? null, checkOutVerified: !g.away,
        checkOutSelfieUrl: g.photo, checkOutPhotoHash: g.hash, checkOutDeviceId: g.deviceId,
        awayReason: rec.awayReason ?? g.away?.awayReason ?? null, awayStatus,
        flagged, flagReason,
        // A new problem re-opens a flag that was cleared at check-in.
        ...(newReasons.length && rec.flagClearedAt ? { flagClearedAt: null, flagClearedById: null, flagClearNote: null } : {}),
      },
    });
    await prisma.activityLog.create({
      data: { action: "ATTENDANCE_CHECK_OUT", entityType: "ATTENDANCE", entityId: rec.id, userId: u.id, changes: { guarded: true, workedMinutes, away: !!g.away, flagged } },
    });
    revalidatePath("/people/attendance");
    revalidatePath("/me/attendance");
    revalidatePath("/people/attendance/flagged");
    return { success: true, data: { workedMinutes, status, locationVerified: !g.away, flagged, awayPending: awayStatus === "PENDING" } };
  }

  // Geo-verify the punch-OUT with the same rules as the punch-in, using the
  // visit type recorded at check-in. Without this you could check in at the
  // venue and check out from home while the worked hours still counted.
  const visitType = (rec.visitType as "OFFICE" | "FIELD" | "CLIENT" | null) ?? "OFFICE";
  const verdict = await evaluateGeo({ lat: input.lat, lng: input.lng, accuracyM: input.accuracyM, visitType, ip }, { siteIds: emp.siteIds, attendanceAllSites: emp.attendanceAllSites, siteId: emp.siteId });

  const okCoords = isValidCoord(input.lat, input.lng);
  const outLat = okCoords ? input.lat! : null;
  const outLng = okCoords ? input.lng! : null;
  const outAccuracy = Number.isFinite(input.accuracyM as number) ? (input.accuracyM as number) : null;
  const outSelfie = safeSelfie(input.selfieUrl);

  const now = new Date();
  const workedMinutes = Math.max(0, Math.round((now.getTime() - rec.checkInAt.getTime()) / 60000));
  // Downgrade to half-day if short — but never overwrite a WFH classification.
  let status = rec.status;
  if (rec.status !== "WFH" && workedMinutes < HALF_DAY_MINUTES) status = "HALF_DAY";

  // A flag raised at check-OUT must not silently clear a flag raised at check-in.
  const flagged = rec.flagged || verdict.flagged;
  const flagReason = rec.flagged
    ? rec.flagReason
    : verdict.flagged
      ? `Check-out: ${verdict.flagReason}`
      : null;

  await prisma.attendanceRecord.update({
    where: { id: rec.id },
    data: {
      checkOutAt: now, workedMinutes, status,
      checkOutLat: outLat, checkOutLng: outLng, checkOutIp: ip, checkOutAccuracyM: outAccuracy,
      checkOutSiteId: verdict.matchedSite?.id ?? null,
      checkOutVerified: verdict.verified,
      ...(outSelfie ? { checkOutSelfieUrl: outSelfie } : {}),
      flagged, flagReason,
    },
  });
  await prisma.activityLog.create({
    data: {
      action: "ATTENDANCE_CHECK_OUT", entityType: "ATTENDANCE", entityId: rec.id, userId: u.id,
      // Report the MERGED flag (a check-in flag survives a clean check-out) so the
      // log and the caller's payload match the persisted row, not just this punch.
      changes: { workedMinutes, checkOutVerified: verdict.verified, flagged },
    },
  });
  revalidatePath("/people/attendance");
  revalidatePath("/me/attendance");
  return { success: true, data: { workedMinutes, status, locationVerified: verdict.verified, flagged } };
}

// ============================================================
// Flagged-punch review queue (HR clears a flag after checking it).
// ============================================================

export interface FlaggedPunch {
  id: string;
  employeeId: string;
  name: string;
  empCode: string;
  date: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  visitType: string | null;
  flagReason: string | null;
  locationVerified: boolean | null;
  checkOutVerified: boolean | null;
  siteName: string | null;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  selfieUrl: string | null;
  checkOutSelfieUrl: string | null;
  checkOutLat: number | null;
  checkOutLng: number | null;
  profilePhotoUrl: string | null;
  awayReason: string | null;
  awayStatus: string | null;
  /** The reporting manager: HR checks an away day with them before deciding. */
  managerName: string | null;
  markedBy: string | null;
  /** Whether this viewer may decide it, and if not, why (guard rules). */
  canDecide: boolean;
  cannotDecideWhy: string | null;
}

type ReviewSubject = { employee: { userId: string | null }; markedById: string | null };

/** The guard's who-decides check for one punch (only while the switch is on). */
async function punchDecisionCheck(viewer: { id: string }, rec: ReviewSubject, cache?: { mgmt?: boolean; approver: Map<string, boolean> }) {
  if (!(await attendanceGuardOn())) return { ok: true as const };
  const mgmt = cache?.mgmt ?? await isManagementUser(viewer.id);
  if (cache) cache.mgmt = mgmt;
  const subjectUserId = rec.employee.userId;
  let subjectIsApprover = false;
  if (subjectUserId) {
    const hit = cache?.approver.get(subjectUserId);
    subjectIsApprover = hit ?? await isAttendanceApproverUser(subjectUserId);
    cache?.approver.set(subjectUserId, subjectIsApprover);
  }
  return mayDecideAttendance({
    deciderUserId: viewer.id, deciderIsManagement: mgmt, subjectUserId, subjectIsApprover, markedByUserId: rec.markedById,
  });
}

/** Every unresolved flagged punch, newest first. Gate: hr:read. */
export async function getFlaggedPunches(limit = 200): Promise<FlaggedPunch[]> {
  const u = await requireUser();
  if (!u?.id || !can(u.role, "hr:read")) return [];
  const mayAct = can(u.role, "hr:write") || can(u.role, "hr:admin");

  const [rows, sites] = await Promise.all([
    prisma.attendanceRecord.findMany({
      where: { flagged: true, flagClearedAt: null },
      orderBy: [{ date: "desc" }, { checkInAt: "desc" }],
      take: Math.min(500, Math.max(1, limit)),
      include: { employee: { select: { id: true, firstName: true, lastName: true, empCode: true, userId: true, photoUrl: true, reportingManager: { select: { firstName: true, lastName: true } } } } },
    }),
    prisma.attendanceSite.findMany({ select: { id: true, name: true } }),
  ]);
  const siteName = new Map(sites.map((s) => [s.id, s.name]));
  const markerIds = Array.from(new Set(rows.map((r) => r.markedById).filter((x): x is string => !!x)));
  const markers = markerIds.length ? await prisma.user.findMany({ where: { id: { in: markerIds } }, select: { id: true, name: true } }) : [];
  const markerName = new Map(markers.map((m) => [m.id, m.name ?? "someone"]));
  const cache = { approver: new Map<string, boolean>() } as { mgmt?: boolean; approver: Map<string, boolean> };

  const out: FlaggedPunch[] = [];
  for (const r of rows) {
    const check = mayAct ? await punchDecisionCheck(u, r, cache) : { ok: false as const, error: "You can look, but not decide." };
    out.push({
      id: r.id,
      employeeId: r.employeeId,
      name: `${r.employee.firstName} ${r.employee.lastName}`.trim(),
      empCode: r.employee.empCode,
      date: r.date.toISOString(),
      checkInAt: r.checkInAt?.toISOString() ?? null,
      checkOutAt: r.checkOutAt?.toISOString() ?? null,
      visitType: r.visitType,
      flagReason: r.flagReason,
      locationVerified: r.locationVerified,
      checkOutVerified: r.checkOutVerified,
      siteName: r.siteId ? siteName.get(r.siteId) ?? null : null,
      lat: r.checkInLat,
      lng: r.checkInLng,
      accuracyM: r.checkInAccuracyM,
      selfieUrl: r.selfieUrl,
      checkOutSelfieUrl: r.checkOutSelfieUrl,
      checkOutLat: r.checkOutLat,
      checkOutLng: r.checkOutLng,
      profilePhotoUrl: r.employee.photoUrl,
      awayReason: r.awayReason,
      awayStatus: r.awayStatus,
      managerName: r.employee.reportingManager
        ? `${r.employee.reportingManager.firstName} ${r.employee.reportingManager.lastName}`.trim()
        : null,
      markedBy: r.markedById ? markerName.get(r.markedById) ?? "someone" : null,
      canDecide: check.ok,
      cannotDecideWhy: check.ok ? null : check.error,
    });
  }
  return out;
}

/**
 * Decide a flagged punch. Approve clears the flag (and approves an away punch);
 * Reject is for an away punch: the day becomes ABSENT. Gate: hr:write ||
 * hr:admin, plus the guard's who-decides rules. Audited.
 */
export async function reviewPunch(recordId: string, decision: "APPROVED" | "REJECTED", note?: string): Promise<Result<{ id: string }>> {
  const u = await requireUser();
  if (!u?.id || (!can(u.role, "hr:write") && !can(u.role, "hr:admin"))) {
    return { success: false, error: "Not authorized." };
  }
  if (decision !== "APPROVED" && decision !== "REJECTED") return { success: false, error: "Invalid decision." };
  const rec = await prisma.attendanceRecord.findUnique({
    where: { id: recordId },
    select: { id: true, flagged: true, flagClearedAt: true, awayStatus: true, markedById: true, employee: { select: { userId: true } } },
  });
  if (!rec) return { success: false, error: "Attendance record not found." };
  if (!rec.flagged || rec.flagClearedAt) return { success: false, error: "This punch isn't waiting for review." };
  const check = await punchDecisionCheck(u, rec);
  if (!check.ok) return { success: false, error: check.error };
  const trimmed = note?.trim() || null;
  if (decision === "REJECTED") {
    if (rec.awayStatus !== "PENDING") return { success: false, error: "Only a punch away from the office can be rejected. Correct other days with a regularization." };
    if (!trimmed || trimmed.length < 5) return { success: false, error: "Say why it's rejected." };
  }
  const now = new Date();
  // Claim it once: a second reviewer or a double-click changes nothing.
  const claimed = await prisma.attendanceRecord.updateMany({
    where: { id: recordId, flagged: true, flagClearedAt: null },
    data: {
      flagged: false, flagClearedById: u.id, flagClearedAt: now, flagClearNote: trimmed,
      ...(rec.awayStatus === "PENDING"
        ? { awayStatus: decision, awayDecidedById: u.id, awayDecidedAt: now, awayDecisionNote: trimmed }
        : {}),
      ...(decision === "REJECTED" ? { status: "ABSENT" as const, workedMinutes: 0 } : {}),
    },
  });
  if (claimed.count === 0) return { success: false, error: "Someone else just decided this one." };
  await prisma.activityLog.create({
    data: {
      action: decision === "REJECTED" ? "ATTENDANCE_AWAY_REJECTED" : rec.awayStatus === "PENDING" ? "ATTENDANCE_AWAY_APPROVED" : "ATTENDANCE_FLAG_CLEARED",
      entityType: "ATTENDANCE", entityId: recordId, userId: u.id, changes: { note: trimmed },
    },
  });
  revalidatePath("/people/attendance/flagged");
  revalidatePath("/people/attendance/muster");
  revalidatePath("/people/attendance");
  return { success: true, data: { id: recordId } };
}

/** Clear a flag after review (kept for existing callers): same as approving it. */
export async function clearAttendanceFlag(recordId: string, note?: string): Promise<Result<{ id: string }>> {
  return reviewPunch(recordId, "APPROVED", note);
}

export interface AttendanceDecisionRow {
  at: string; kind: string; decider: string; subject: string; date: string; note: string | null; own: boolean;
}

/** Who decided what in the last N days: punch reviews, corrections, days entered by hand. Gate: hr:read. */
export async function getAttendanceDecisionLog(days = 7): Promise<{ rows: AttendanceDecisionRow[]; byDecider: { decider: string; count: number }[] }> {
  const u = await requireUser();
  if (!u?.id || !can(u.role, "hr:read")) return { rows: [], byDecider: [] };
  const since = new Date(Date.now() - Math.min(31, Math.max(1, days)) * 86_400_000);
  const KIND: Record<string, string> = {
    ATTENDANCE_FLAG_CLEARED: "Cleared a flag",
    ATTENDANCE_AWAY_APPROVED: "Approved away punch",
    ATTENDANCE_AWAY_REJECTED: "Rejected away punch",
    ATTENDANCE_MANUAL_MARK: "Entered a day by hand",
    REGULARIZATION_APPROVED: "Approved a correction",
    REGULARIZATION_REJECTED: "Rejected a correction",
  };
  const logs = await prisma.activityLog.findMany({
    where: { createdAt: { gte: since }, action: { in: Object.keys(KIND) } },
    orderBy: { createdAt: "desc" },
    take: 400,
    select: { action: true, entityId: true, userId: true, createdAt: true, changes: true },
  });
  const attIds = logs.filter((l) => l.action.startsWith("ATTENDANCE_")).map((l) => l.entityId);
  const regIds = logs.filter((l) => l.action.startsWith("REGULARIZATION_")).map((l) => l.entityId);
  const [atts, regs, users] = await Promise.all([
    prisma.attendanceRecord.findMany({ where: { id: { in: attIds } }, select: { id: true, date: true, employee: { select: { firstName: true, lastName: true, userId: true } } } }),
    prisma.regularization.findMany({ where: { id: { in: regIds } }, select: { id: true, date: true, employee: { select: { firstName: true, lastName: true, userId: true } } } }),
    prisma.user.findMany({ where: { id: { in: Array.from(new Set(logs.map((l) => l.userId).filter((x): x is string => !!x))) } }, select: { id: true, name: true } }),
  ]);
  const subj = new Map([...atts, ...regs].map((x) => [x.id, x]));
  const uname = new Map(users.map((x) => [x.id, x.name ?? "Someone"]));
  const rows: AttendanceDecisionRow[] = logs.map((l) => {
    const s = subj.get(l.entityId);
    const ch = (l.changes ?? {}) as { note?: string | null };
    return {
      at: l.createdAt.toISOString(),
      kind: KIND[l.action] ?? l.action,
      decider: l.userId ? uname.get(l.userId) ?? "Someone" : "System",
      subject: s ? `${s.employee.firstName} ${s.employee.lastName}`.trim() : "—",
      date: s ? s.date.toISOString() : l.createdAt.toISOString(),
      note: typeof ch.note === "string" ? ch.note : null,
      own: !!s?.employee.userId && s.employee.userId === l.userId,
    };
  });
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.decider, (counts.get(r.decider) ?? 0) + 1);
  return { rows, byDecider: Array.from(counts, ([decider, count]) => ({ decider, count })).sort((a, b) => b.count - a.count) };
}

// ============================================================
// One day's punches: photo, time, place
// ============================================================
export interface PunchSide {
  at: string;
  photo: string | null;
  siteName: string | null;
  verified: boolean | null;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
}
export interface PunchDetailsData {
  checkIn: PunchSide | null;
  checkOut: PunchSide | null;
  awayReason: string | null;
  awayStatus: string | null;
}

/** What was captured on one day. My own day by default; someone else's needs hr:read. */
export async function getPunchDetails(input: { day: string; employeeId?: string }): Promise<Result<PunchDetailsData | null>> {
  const u = await requireUser();
  if (!u?.id) return { success: false, error: "Not signed in." };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input?.day ?? "") ? new Date(`${input.day}T00:00:00.000Z`) : null;
  if (!date || isNaN(date.getTime())) return { success: false, error: "Pick a valid day." };

  let employeeId: string;
  if (input.employeeId !== undefined) {
    const mine = can(u.role, "hr:read") ? null : await myEmployee(u.id);
    if (!can(u.role, "hr:read") && mine?.id !== input.employeeId) return { success: false, error: "You can only see your own attendance." };
    employeeId = String(input.employeeId);
  } else {
    const emp = await myEmployee(u.id);
    if (!emp) return { success: false, error: "Your account isn't linked to an employee record yet." };
    employeeId = emp.id;
  }

  const r = await prisma.attendanceRecord.findUnique({
    where: { employeeId_date: { employeeId, date } },
    select: {
      checkInAt: true, selfieUrl: true, siteId: true, locationVerified: true, checkInLat: true, checkInLng: true, checkInAccuracyM: true,
      checkOutAt: true, checkOutSelfieUrl: true, checkOutSiteId: true, checkOutVerified: true, checkOutLat: true, checkOutLng: true, checkOutAccuracyM: true,
      awayReason: true, awayStatus: true,
    },
  });
  if (!r) return { success: true, data: null };
  const siteIds = [r.siteId, r.checkOutSiteId].filter((x): x is string => !!x);
  const sites = siteIds.length ? await prisma.attendanceSite.findMany({ where: { id: { in: siteIds } }, select: { id: true, name: true } }) : [];
  const siteName = (id: string | null) => sites.find((s) => s.id === id)?.name ?? null;
  return {
    success: true,
    data: {
      checkIn: r.checkInAt ? {
        at: r.checkInAt.toISOString(), photo: r.selfieUrl, siteName: siteName(r.siteId), verified: r.locationVerified,
        lat: r.checkInLat, lng: r.checkInLng, accuracyM: r.checkInAccuracyM,
      } : null,
      checkOut: r.checkOutAt ? {
        at: r.checkOutAt.toISOString(), photo: r.checkOutSelfieUrl, siteName: siteName(r.checkOutSiteId), verified: r.checkOutVerified,
        lat: r.checkOutLat, lng: r.checkOutLng, accuracyM: r.checkOutAccuracyM,
      } : null,
      awayReason: r.awayReason, awayStatus: r.awayStatus,
    },
  };
}

/** Photos and anti-cheating marks: never sent with a list of days. */
const PUNCH_PRIVATE_FIELDS = {
  selfieUrl: true, checkOutSelfieUrl: true, checkInPhotoHash: true, checkOutPhotoHash: true,
  checkInDeviceId: true, checkOutDeviceId: true,
} as const;

// ============================================================
// My attendance (today + month)
// ============================================================
export async function getMyAttendance(year?: number, month?: number) {
  const u = await requireUser();
  if (!u?.id) return null;
  const emp = await myEmployee(u.id);
  if (!emp) return { linked: false as const };

  const today = istTodayUtcMidnight();
  const y = year ?? today.getUTCFullYear();
  const m = month ?? today.getUTCMonth();
  const from = new Date(Date.UTC(y, m, 1));
  const to = new Date(Date.UTC(y, m + 1, 0));

  // The photos (up to ~170 KB each) stay out of this list; getPunchDetails
  // fetches them for one day.
  const omit = PUNCH_PRIVATE_FIELDS;
  const [punch, monthRecs, siteRows, regularizations] = await Promise.all([
    loadPunchDay(emp.id),
    prisma.attendanceRecord.findMany({ where: { employeeId: emp.id, date: { gte: from, lte: to } }, omit, orderBy: { date: "desc" } }),
    prisma.attendanceSite.findMany({ select: { id: true, name: true, isActive: true, lat: true, lng: true } }),
    // My recent regularization requests (90 days) so I can see and cancel them.
    prisma.regularization.findMany({
      where: { employeeId: emp.id, createdAt: { gte: new Date(Date.now() - 90 * 24 * 60 * 60_000) } },
      include: { leaveType: { select: { code: true, name: true } } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 60,
    }),
  ]);

  const presentDays = monthRecs.filter((r) => r.status === "PRESENT" || r.status === "WFH").length;
  const halfDays = monthRecs.filter((r) => r.status === "HALF_DAY").length;
  const totalMinutes = monthRecs.reduce((s, r) => s + r.workedMinutes, 0);

  // siteId is a plain String (no relation) — expose an id→name map so the UI can
  // label a check-in's site. geoEnabled = any ACTIVE site with lat AND lng.
  const sites: Record<string, string> = Object.fromEntries(siteRows.map((s) => [s.id, s.name]));
  const geoEnabled = siteRows.some((s) => s.isActive && s.lat != null && s.lng != null);

  return {
    linked: true as const, employeeId: emp.id, year: y, month: m,
    // The record the punch button acts on: yesterday's while a late shift is open.
    today: punch.rec, records: monthRecs, sites, geoEnabled, regularizations,
    stats: { presentDays, halfDays, totalHours: Math.round(totalMinutes / 60) },
  };
}

// ============================================================
// Regularization
// ============================================================
// One request = one day. Attendance options correct the punches; leave options
// (Sick / Earned / Wellness) deduct a day from that balance; Week Off marks the
// day off with no deduction. The day's state before approval is snapshotted on
// the request, so a cancellation puts the original punches back exactly.

const REGN_PATHS = [
  "/people/attendance", "/people/attendance/regularizations", "/people/attendance/muster",
  "/me/attendance", "/me/team-requests", "/people/leave", "/me/leave",
];
function revalidateRegn() {
  for (const p of REGN_PATHS) revalidatePath(p);
}

/** Today in India as a UTC-midnight date (how AttendanceRecord.date is stored). */
function istTodayUtcMidnight(): Date {
  const ist = new Date(Date.now() + 330 * 60_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
}

const REGN_LEAVE_ERRORS = {
  INSUFFICIENT: "INSUFFICIENT_BALANCE",
} as const;

/** Not a holiday — the same rule the Leave module charges on (every weekday is a working day: lib/hr/work-week). */
async function isLeaveChargeableDay(date: Date, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<boolean> {
  const next = new Date(date.getTime() + 24 * 60 * 60_000);
  const hol = await db.holiday.findFirst({ where: { date: { gte: date, lt: next } }, select: { id: true } });
  return !hol;
}

/** Leave types the Regularize form offers, with this employee's balance for the year. */
export async function getRegularizationLeaveOptions(date?: string) {
  const u = await requireUser();
  if (!u?.id) return [];
  const emp = await myEmployee(u.id);
  if (!emp) return [];
  const d = date ? new Date(date + "T00:00:00.000Z") : istTodayUtcMidnight();
  const year = isNaN(d.getTime()) ? istTodayUtcMidnight().getUTCFullYear() : d.getUTCFullYear();
  const types = await prisma.leaveType.findMany({
    where: { code: { in: [...REGULARIZATION_LEAVE_CODES] }, isActive: true },
    select: { id: true, code: true, name: true, accrualPerYear: true, allowNegative: true },
  });
  const bals = await prisma.leaveBalance.findMany({
    where: { employeeId: emp.id, year, leaveTypeId: { in: types.map((t) => t.id) } },
    select: { leaveTypeId: true, entitled: true, carriedForward: true, used: true, pending: true },
  });
  return REGULARIZATION_LEAVE_CODES.map((code) => {
    const t = types.find((x) => x.code === code);
    if (!t) return { code, leaveTypeId: null, name: null, available: null, allowNegative: false };
    const b = bals.find((x) => x.leaveTypeId === t.id);
    const available = b ? b.entitled + b.carriedForward - b.used - b.pending : t.accrualPerYear;
    return { code, leaveTypeId: t.id, name: t.name, available, allowNegative: t.allowNegative };
  });
}

export async function requestRegularization(input: {
  date: string; requestedStatus: string; reason: string; checkIn?: string; checkOut?: string;
}): Promise<Result<{ id: string }>> {
  const u = await requireUser();
  if (!u?.id) return { success: false, error: "Not signed in." };
  const emp = await myEmployee(u.id);
  if (!emp) return { success: false, error: "No employee record." };
  if (!input.reason?.trim()) return { success: false, error: "Please give a reason." };

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date ?? "")) return { success: false, error: "Invalid date." };
  const date = new Date(input.date + "T00:00:00.000Z");
  if (isNaN(date.getTime())) return { success: false, error: "Invalid date." };
  const option = parseRegularizationOption(input.requestedStatus);
  if (!option) return { success: false, error: "Pick what to mark the day as." };
  // A week off is planned ahead, so the team can see who is off when; anything
  // else fixes a day that has already happened.
  const today = istTodayUtcMidnight();
  if (option.kind === "WEEK_OFF") {
    if (date.getTime() > today.getTime() + WEEK_OFF_PLAN_AHEAD_DAYS * 86_400_000)
      return { success: false, error: `A week off can be booked up to ${WEEK_OFF_PLAN_AHEAD_DAYS} days ahead.` };
  } else if (date > today) {
    return { success: false, error: "You can only regularize today or an earlier day." };
  }

  // --- Duplicate guards -------------------------------------------------
  const [rec, openRegn, leaveOnDay] = await Promise.all([
    prisma.attendanceRecord.findUnique({ where: { employeeId_date: { employeeId: emp.id, date } } }),
    prisma.regularization.findFirst({ where: { employeeId: emp.id, date, status: "PENDING" }, select: { id: true } }),
    prisma.leaveRequest.findFirst({
      where: { employeeId: emp.id, status: { in: ["PENDING", "APPROVED"] }, startDate: { lte: date }, endDate: { gte: date } },
      select: { status: true, leaveType: { select: { name: true } } },
    }),
  ]);
  if (openRegn) return { success: false, error: "You already have a regularization waiting for approval on this day." };
  if (leaveOnDay) {
    return {
      success: false,
      error: `This day already has ${leaveOnDay.status === "PENDING" ? "a pending" : "an approved"} ${leaveOnDay.leaveType.name} request. Cancel it under Leave first if it's wrong.`,
    };
  }
  if (option.kind !== "ATTENDANCE" && (rec?.status === "ON_LEAVE" || rec?.status === "WEEKEND")) {
    return { success: false, error: `This day is already marked as ${rec.status === "ON_LEAVE" ? "leave" : "a week off"}.` };
  }
  if (option.kind === "ATTENDANCE" && rec?.status === "ON_LEAVE") {
    return { success: false, error: "This day is marked as leave. Cancel that first, then regularize the punches." };
  }
  if (option.kind === "WEEK_OFF") {
    const full = await weekOffLimitError(prisma, emp.id, date, true);
    if (full) return { success: false, error: full };
  }

  // --- Times (attendance options only) ---------------------------------
  let requestedCheckIn: Date | null = null;
  let requestedCheckOut: Date | null = null;
  if (option.kind === "ATTENDANCE") {
    if (input.checkIn) {
      requestedCheckIn = istWallToUtc(input.date, input.checkIn);
      if (!requestedCheckIn) return { success: false, error: "The In time isn't valid." };
    }
    if (input.checkOut) {
      requestedCheckOut = istWallToUtc(input.date, input.checkOut);
      if (!requestedCheckOut) return { success: false, error: "The Out time isn't valid." };
    }
    if (!requestedCheckIn && !requestedCheckOut)
      return { success: false, error: "Enter the In time, the Out time, or both." };
    const effectiveIn = requestedCheckIn ?? rec?.checkInAt ?? null;
    if (requestedCheckOut && effectiveIn) {
      const resolved = resolveOvernight(effectiveIn, requestedCheckOut);
      if (!resolved) return { success: false, error: "The Out time must be after the In time." };
      requestedCheckOut = resolved;
    }
    const now = new Date();
    if ((requestedCheckIn && requestedCheckIn > now) || (requestedCheckOut && requestedCheckOut > now))
      return { success: false, error: "That time hasn't happened yet." };
  }

  // Guard: past the monthly limit, Management decides (owner decision, 22 Dec).
  let guardFields: { needsManagement?: boolean; monthCountAtRequest?: number } = {};
  if (await attendanceGuardOn()) {
    const { start, end } = monthWindow(date);
    const earlier = await prisma.regularization.count({
      where: { employeeId: emp.id, date: { gte: start, lt: end }, status: { in: ["PENDING", "APPROVED"] } },
    });
    guardFields = { needsManagement: overCorrectionLimit(earlier, await correctionsPerMonth()), monthCountAtRequest: earlier + 1 };
  }

  const base = {
    employeeId: emp.id,
    attendanceRecordId: rec?.id ?? null,
    date,
    requestedCheckIn,
    requestedCheckOut,
    reason: input.reason.trim(),
    approverId: emp.reportingManagerId,
    ...guardFields,
  };

  if (option.kind === "ATTENDANCE" || option.kind === "WEEK_OFF") {
    const reg = await prisma.regularization.create({
      data: { ...base, requestedStatus: option.kind === "WEEK_OFF" ? "WEEKEND" : option.status },
    });
    await prisma.activityLog.create({
      data: { action: "REGULARIZATION_REQUESTED", entityType: "REGULARIZATION", entityId: reg.id, userId: u.id, changes: { date: input.date, option: input.requestedStatus } },
    });
    revalidateRegn();
    return { success: true, data: { id: reg.id } };
  }

  // --- Leave option: reserve one day on the balance --------------------
  const type = await prisma.leaveType.findFirst({ where: { code: option.leaveCode, isActive: true } });
  if (!type) return { success: false, error: "That leave type isn't set up yet. Ask HR to add it under Leave settings." };
  if (!(await isLeaveChargeableDay(date)))
    return { success: false, error: "That day is a holiday, so no leave is needed." };

  const year = date.getUTCFullYear();
  try {
    const reg = await prisma.$transaction(async (tx) => {
      const bal = await tx.leaveBalance.upsert({
        where: { employeeId_leaveTypeId_year: { employeeId: emp.id, leaveTypeId: type.id, year } },
        create: { employeeId: emp.id, leaveTypeId: type.id, year, entitled: type.accrualPerYear },
        update: {},
      });
      const available = bal.entitled + bal.carriedForward - bal.used - bal.pending;
      if (!type.allowNegative && available < 1 - 1e-9) throw new Error(`${REGN_LEAVE_ERRORS.INSUFFICIENT}:${available}`);
      await tx.leaveBalance.update({ where: { id: bal.id }, data: { pending: { increment: 1 } } });
      const created = await tx.regularization.create({
        data: { ...base, requestedStatus: "ON_LEAVE", leaveTypeId: type.id },
      });
      await tx.activityLog.create({
        data: { action: "REGULARIZATION_REQUESTED", entityType: "REGULARIZATION", entityId: created.id, userId: u.id, changes: { date: input.date, option: input.requestedStatus, leaveType: type.code } },
      });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    revalidateRegn();
    return { success: true, data: { id: reg.id } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg.startsWith(REGN_LEAVE_ERRORS.INSUFFICIENT)) {
      const avail = Number(msg.split(":")[1] ?? 0);
      return { success: false, error: `Not enough ${type.name} balance: ${Math.max(0, avail)} day(s) available. Pick another leave type or Present/Half day.` };
    }
    return { success: false, error: "Could not submit the request. Please try again." };
  }
}

const QUEUE_INCLUDE = {
  employee: { select: { id: true, firstName: true, lastName: true, empCode: true, userId: true } },
  leaveType: { select: { code: true, name: true } },
  attendanceRecord: { select: { checkInAt: true, checkOutAt: true, status: true, workedMinutes: true } },
} satisfies Prisma.RegularizationInclude;

export async function getRegularizationQueue(opts?: { routedToMe?: boolean }) {
  const u = await requireUser();
  if (!u?.id) return { rows: [] };
  const isHr = can(u.role, "hr:approve");
  const me = await myEmployee(u.id);
  // `routedToMe` (the /me/team-requests page) shows only rows waiting on this
  // user, even for HR approvers who otherwise see every pending request.
  const where: Prisma.RegularizationWhereInput = isHr && !opts?.routedToMe
    ? { status: "PENDING" }
    : me ? { status: "PENDING", approverId: me.id } : { id: "__none__" };

  const found = await prisma.regularization.findMany({
    where,
    include: QUEUE_INCLUDE,
    orderBy: { createdAt: "asc" },
  });
  // Guard on: say up front which ones this viewer can't decide, and why.
  const guard = await attendanceGuardOn();
  const mgmt = guard ? await isManagementUser(u.id) : false;
  const approverCache = new Map<string, boolean>();
  const rows = [];
  for (const r of found) {
    let blockedWhy: string | null = null;
    if (guard) {
      const sid = r.employee.userId;
      let subjectIsApprover = false;
      if (sid) {
        subjectIsApprover = approverCache.get(sid) ?? await isAttendanceApproverUser(sid);
        approverCache.set(sid, subjectIsApprover);
      }
      const c = mayDecideAttendance({ deciderUserId: u.id, deciderIsManagement: mgmt, subjectUserId: sid, subjectIsApprover, needsManagement: r.needsManagement });
      blockedWhy = c.ok ? null : c.error;
    }
    rows.push({ ...r, blockedWhy });
  }
  return { rows };
}

/** Approved in the last 45 days, for HR to undo one approved by mistake. */
export async function getRecentApprovedRegularizations() {
  const u = await requireUser();
  if (!u?.id || !can(u.role, "hr:approve")) return { rows: [] };
  const since = new Date(Date.now() - 45 * 24 * 60 * 60_000);
  const rows = await prisma.regularization.findMany({
    where: { status: "APPROVED", decidedAt: { gte: since } },
    include: QUEUE_INCLUDE,
    orderBy: { decidedAt: "desc" },
    take: 200,
  });
  return { rows };
}

export async function decideRegularization(id: string, decision: "APPROVED" | "REJECTED", note?: string): Promise<Result<{ id: string }>> {
  const u = await requireUser();
  if (!u?.id) return { success: false, error: "Not signed in." };
  if (decision !== "APPROVED" && decision !== "REJECTED") return { success: false, error: "Invalid decision." };
  const isHr = can(u.role, "hr:approve");
  const me = await myEmployee(u.id);

  const reg = await prisma.regularization.findUnique({ where: { id }, include: { leaveType: true } });
  if (!reg || reg.status !== "PENDING") return { success: false, error: "Not found or already decided." };
  const mgmt = await isManagementUser(u.id);
  if (!isHr && !mgmt && !(me && reg.approverId === me.id)) return { success: false, error: "You're not the approver." };
  if (me && reg.employeeId === me.id && !isHr) return { success: false, error: "You can't approve your own request." };
  if (await attendanceGuardOn()) {
    const subject = await prisma.employee.findUnique({ where: { id: reg.employeeId }, select: { userId: true } });
    const check = mayDecideAttendance({
      deciderUserId: u.id, deciderIsManagement: mgmt,
      subjectUserId: subject?.userId ?? null,
      subjectIsApprover: await isAttendanceApproverUser(subject?.userId),
      needsManagement: reg.needsManagement,
    });
    if (!check.ok) return { success: false, error: check.error };
  }

  const isLeave = reg.requestedStatus === "ON_LEAVE" && !!reg.leaveTypeId;
  const year = reg.date.getUTCFullYear();
  if (decision === "APPROVED" && reg.requestedStatus === "ON_LEAVE" && !reg.leaveTypeId)
    return { success: false, error: "This older leave request has no leave type, so approving it would mark leave without deducting any. Reject it and ask the employee to request again, choosing Sick, Earned or Wellness Leave." };

  try {
    await prisma.$transaction(async (tx) => {
      // Claim PENDING → decision atomically: a double-click or a second approver
      // matches zero rows, so balances and the attendance row move exactly once.
      const claimed = await tx.regularization.updateMany({
        where: { id, status: "PENDING" },
        data: { status: decision, decidedAt: new Date(), decisionNote: note?.trim() || null, approverId: me?.id ?? reg.approverId, decidedByUserId: u.id },
      });
      if (claimed.count === 0) throw new Error("ALREADY_DECIDED");

      if (decision === "REJECTED") {
        // Nothing was applied to the day, so the original punches are untouched.
        // A leave request gives back the day it reserved.
        if (isLeave) {
          await tx.leaveBalance.updateMany({
            where: { employeeId: reg.employeeId, leaveTypeId: reg.leaveTypeId!, year, pending: { gte: 1 } },
            data: { pending: { decrement: 1 } },
          });
        }
        await tx.activityLog.create({
          data: { action: "REGULARIZATION_REJECTED", entityType: "REGULARIZATION", entityId: id, userId: u.id, changes: { note: note?.trim() || null } },
        });
        return;
      }

      // ---- APPROVED: snapshot the day, then apply ----
      const before = await tx.attendanceRecord.findUnique({
        where: { employeeId_date: { employeeId: reg.employeeId, date: reg.date } },
      });
      // Any option: a day already covered by leave can't also be marked present,
      // a week off, or a second leave, or payroll counts it twice.
      const clash = await tx.leaveRequest.findFirst({
        where: { employeeId: reg.employeeId, status: { in: ["PENDING", "APPROVED"] }, startDate: { lte: reg.date }, endDate: { gte: reg.date } },
        select: { id: true },
      });
      if (clash) throw new Error("LEAVE_CLASH");
      // The day may have become a holiday since the request.
      if (isLeave && !(await isLeaveChargeableDay(reg.date, tx))) throw new Error("NOT_CHARGEABLE");
      // Same-day week-off limit, against the days already granted (Serializable,
      // so two approvals for the last place can't both succeed).
      if (reg.requestedStatus === "WEEKEND") {
        const full = await weekOffLimitError(tx, reg.employeeId, reg.date, false);
        if (full) throw new Error(`WEEK_OFF_FULL:${full}`);
      }

      let after: { checkInAt: Date | null; checkOutAt: Date | null; status: Prisma.AttendanceRecordCreateInput["status"]; workedMinutes: number };
      if (reg.requestedStatus === "ON_LEAVE" || reg.requestedStatus === "WEEKEND") {
        // A leave day or week off carries no punches, so it can't show as late.
        after = { checkInAt: null, checkOutAt: null, status: reg.requestedStatus, workedMinutes: 0 };
      } else {
        after = applyAttendanceRegularization({
          requestedStatus: reg.requestedStatus as "PRESENT" | "WFH" | "HALF_DAY",
          requestedCheckIn: reg.requestedCheckIn,
          requestedCheckOut: reg.requestedCheckOut,
          original: before,
        });
      }

      const saved = await tx.attendanceRecord.upsert({
        where: { employeeId_date: { employeeId: reg.employeeId, date: reg.date } },
        create: { employeeId: reg.employeeId, date: reg.date, ...after, source: "MANUAL", isRegularized: true },
        update: { ...after, isRegularized: true },
      });

      let leaveRequestId: string | null = null;
      if (isLeave) {
        const lr = await tx.leaveRequest.create({
          data: {
            employeeId: reg.employeeId, leaveTypeId: reg.leaveTypeId!,
            startDate: reg.date, endDate: reg.date, startPart: "FULL", endPart: "FULL", days: 1,
            reason: `Via attendance regularization: ${reg.reason}`.slice(0, 500),
            status: "APPROVED", approverId: me?.id ?? reg.approverId, decidedAt: new Date(),
          },
        });
        leaveRequestId = lr.id;
        await tx.leaveBalance.updateMany({
          where: { employeeId: reg.employeeId, leaveTypeId: reg.leaveTypeId!, year },
          data: { pending: { decrement: 1 }, used: { increment: 1 } },
        });
      }

      await tx.regularization.update({
        where: { id },
        data: {
          attendanceRecordId: saved.id,
          leaveRequestId,
          originalRecordExisted: !!before,
          originalCheckIn: before?.checkInAt ?? null,
          originalCheckOut: before?.checkOutAt ?? null,
          originalStatus: before?.status ?? null,
          originalWorkedMinutes: before?.workedMinutes ?? null,
          originalIsRegularized: before?.isRegularized ?? null,
        },
      });

      await tx.activityLog.create({
        data: {
          action: "REGULARIZATION_APPROVED", entityType: "REGULARIZATION", entityId: id, userId: u.id,
          changes: {
            original: before
              ? { checkInAt: before.checkInAt?.toISOString() ?? null, checkOutAt: before.checkOutAt?.toISOString() ?? null, status: before.status, workedMinutes: before.workedMinutes }
              : null,
            applied: { checkInAt: after.checkInAt?.toISOString() ?? null, checkOutAt: after.checkOutAt?.toISOString() ?? null, status: after.status, workedMinutes: after.workedMinutes },
            leaveType: reg.leaveType?.code ?? null,
          },
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "ALREADY_DECIDED") return { success: false, error: "This request was already decided." };
    if (msg === "LEAVE_CLASH") return { success: false, error: "This day already has a leave request. Reject this one, or cancel that leave first." };
    if (msg === "NOT_CHARGEABLE") return { success: false, error: "This day is now a holiday, so no leave should be charged. Reject this request." };
    if (msg.startsWith("WEEK_OFF_FULL:")) return { success: false, error: `${msg.slice("WEEK_OFF_FULL:".length)} Reject this request, or move someone else's week off first.` };
    return { success: false, error: "Could not record the decision. Please try again." };
  }
  revalidateRegn();
  return { success: true, data: { id } };
}

/**
 * Cancel a regularization.
 * - PENDING: the employee (or their approver / HR) withdraws it; a reserved leave day is given back.
 * - APPROVED: the employee, their approver or HR undoes it; the day's original punches, status and
 *   hours are put back, and a leave day is returned to the balance.
 * Only the most recent approved regularization on a day can be undone, so restores never cross.
 */
export async function cancelRegularization(id: string, note?: string): Promise<Result<{ id: string }>> {
  const u = await requireUser();
  if (!u?.id) return { success: false, error: "Not signed in." };
  const isHr = can(u.role, "hr:approve");
  const me = await myEmployee(u.id);

  const reg = await prisma.regularization.findUnique({ where: { id } });
  if (!reg || (reg.status !== "PENDING" && reg.status !== "APPROVED"))
    return { success: false, error: "Only a pending or approved request can be cancelled." };
  const isOwner = !!me && reg.employeeId === me.id;
  const isApprover = !!me && reg.approverId === me.id;
  if (!isOwner && !isApprover && !isHr) return { success: false, error: "You can't cancel this request." };

  const isLeave = reg.requestedStatus === "ON_LEAVE" && !!reg.leaveTypeId;
  const year = reg.date.getUTCFullYear();
  const wasApproved = reg.status === "APPROVED";

  if (wasApproved) {
    const later = await prisma.regularization.findFirst({
      where: { employeeId: reg.employeeId, date: reg.date, status: "APPROVED", id: { not: id }, decidedAt: { gt: reg.decidedAt ?? new Date(0) } },
      select: { id: true },
    });
    if (later) return { success: false, error: "A later regularization was approved for this day. Cancel that one first." };
    if (reg.originalRecordExisted == null)
      return { success: false, error: "This request was approved before original punches were recorded, so it can't be undone automatically. Ask HR to correct the day in the muster." };
    // Payroll already closed for that month: the sheet is frozen, so the day can't change under it.
    const m = reg.date.getUTCMonth() + 1;
    const y = reg.date.getUTCFullYear();
    const fy = m >= 4 ? `${y}-${String((y + 1) % 100).padStart(2, "0")}` : `${y - 1}-${String(y % 100).padStart(2, "0")}`;
    const finalSheet = await prisma.monthlyAttendanceSheet.findFirst({
      where: { employeeId: reg.employeeId, fy, month: m, status: "FINAL" },
      select: { id: true },
    });
    if (finalSheet) return { success: false, error: "This month's attendance is already final for payroll. Ask HR to reopen the sheet first." };
  }

  try {
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.regularization.updateMany({
        where: { id, status: reg.status },
        data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: u.id, decisionNote: note?.trim() || reg.decisionNote },
      });
      if (claimed.count === 0) throw new Error("ALREADY_CHANGED");

      if (wasApproved) {
        // Re-checked inside the transaction so a concurrent approval can't slip in.
        const laterInTx = await tx.regularization.findFirst({
          where: { employeeId: reg.employeeId, date: reg.date, status: "APPROVED", id: { not: id }, decidedAt: { gt: reg.decidedAt ?? new Date(0) } },
          select: { id: true },
        });
        if (laterInTx) throw new Error("LATER_APPROVED");

        // Only restore if the day still reads exactly as this approval left it;
        // a later punch or a muster correction must not be wiped.
        const cur = await tx.attendanceRecord.findUnique({ where: { employeeId_date: { employeeId: reg.employeeId, date: reg.date } } });
        const snap = reg.originalRecordExisted
          ? { checkInAt: reg.originalCheckIn, checkOutAt: reg.originalCheckOut, status: reg.originalStatus ?? "PRESENT", workedMinutes: reg.originalWorkedMinutes ?? 0 }
          : null;
        const applied = reg.requestedStatus === "ON_LEAVE" || reg.requestedStatus === "WEEKEND"
          ? { checkInAt: null, checkOutAt: null, status: reg.requestedStatus, workedMinutes: 0 }
          : applyAttendanceRegularization({
              requestedStatus: reg.requestedStatus as "PRESENT" | "WFH" | "HALF_DAY",
              requestedCheckIn: reg.requestedCheckIn,
              requestedCheckOut: reg.requestedCheckOut,
              original: snap,
            });
        const same = (a: Date | null | undefined, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);
        if (!cur || !same(cur.checkInAt, applied.checkInAt) || !same(cur.checkOutAt, applied.checkOutAt)
          || cur.status !== applied.status || cur.workedMinutes !== applied.workedMinutes)
          throw new Error("DAY_CHANGED");
      }

      if (!wasApproved) {
        if (isLeave) {
          await tx.leaveBalance.updateMany({
            where: { employeeId: reg.employeeId, leaveTypeId: reg.leaveTypeId!, year, pending: { gte: 1 } },
            data: { pending: { decrement: 1 } },
          });
        }
      } else {
        // Put the day back exactly as it was before approval.
        if (reg.originalRecordExisted) {
          await tx.attendanceRecord.updateMany({
            where: { employeeId: reg.employeeId, date: reg.date },
            data: {
              checkInAt: reg.originalCheckIn,
              checkOutAt: reg.originalCheckOut,
              status: reg.originalStatus ?? "PRESENT",
              workedMinutes: reg.originalWorkedMinutes ?? 0,
              isRegularized: reg.originalIsRegularized ?? false,
            },
          });
        } else {
          await tx.attendanceRecord.deleteMany({ where: { employeeId: reg.employeeId, date: reg.date } });
        }
        if (isLeave) {
          if (reg.leaveRequestId) {
            await tx.leaveRequest.updateMany({
              where: { id: reg.leaveRequestId, status: "APPROVED" },
              data: { status: "CANCELLED", decisionNote: "Attendance regularization cancelled" },
            });
          }
          await tx.leaveBalance.updateMany({
            where: { employeeId: reg.employeeId, leaveTypeId: reg.leaveTypeId!, year, used: { gte: 1 } },
            data: { used: { decrement: 1 } },
          });
        }
      }

      await tx.activityLog.create({
        data: {
          action: "REGULARIZATION_CANCELLED", entityType: "REGULARIZATION", entityId: id, userId: u.id,
          changes: {
            wasStatus: reg.status,
            restored: wasApproved
              ? { recordExisted: reg.originalRecordExisted, checkInAt: reg.originalCheckIn?.toISOString() ?? null, checkOutAt: reg.originalCheckOut?.toISOString() ?? null, status: reg.originalStatus, workedMinutes: reg.originalWorkedMinutes }
              : null,
            note: note?.trim() || null,
          },
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "ALREADY_CHANGED") return { success: false, error: "This request changed in the meantime. Refresh and try again." };
    if (msg === "LATER_APPROVED") return { success: false, error: "A later regularization was approved for this day. Cancel that one first." };
    if (msg === "DAY_CHANGED") return { success: false, error: "This day has changed since it was approved (a new punch or an HR correction), so it can't be undone automatically. Ask HR to correct it in the muster." };
    return { success: false, error: "Could not cancel the request. Please try again." };
  }
  revalidateRegn();
  return { success: true, data: { id } };
}

// ============================================================
// HR backend — manual attendance entry & employee picker
// ============================================================
// Must match every status the Muster "Correct attendance" dialog offers (incl. WEEKEND).
const MANUAL_STATUSES = ["PRESENT", "ABSENT", "HALF_DAY", "WFH", "ON_LEAVE", "HOLIDAY", "WEEKEND"] as const;
type ManualStatus = (typeof MANUAL_STATUSES)[number];

/** Employees an HR user can pick when entering attendance manually. */
export async function getAttendanceEmployees() {
  const u = await requireUser();
  if (!can(u?.role, "hr:write") && !can(u?.role, "hr:admin")) return [];
  return prisma.employee.findMany({
    where: { deletedAt: null },
    select: { id: true, firstName: true, lastName: true, empCode: true },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });
}

/**
 * HR manually marks/enters a day's attendance from the backend (flowchart:
 * "marked/entered manually by HR"). Idempotent on @@unique([employeeId, date]);
 * records the entry as MANUAL and clears any auto-flag on that day.
 */
export async function markAttendanceManually(input: {
  employeeId: string; date: string; status: string; note?: string;
}): Promise<Result<{ id: string }>> {
  const u = await requireUser();
  if (!can(u?.role, "hr:write") && !can(u?.role, "hr:admin"))
    return { success: false, error: "Not authorized." };

  if (!input.employeeId) return { success: false, error: "Pick an employee." };
  if (!MANUAL_STATUSES.includes(input.status as ManualStatus))
    return { success: false, error: "Invalid status." };

  const date = new Date(input.date + "T00:00:00.000Z");
  if (isNaN(date.getTime())) return { success: false, error: "Invalid date." };

  const emp = await prisma.employee.findFirst({
    where: { id: input.employeeId, deletedAt: null },
    select: { id: true, userId: true },
  });
  if (!emp) return { success: false, error: "Employee not found." };

  const status = input.status as ManualStatus;
  if (status === "WEEKEND") {
    const full = await weekOffLimitError(prisma, emp.id, date, false);
    if (full) return { success: false, error: full };
  }
  const workedMinutes =
    status === "PRESENT" || status === "WFH" ? FULL_DAY_MINUTES
      : status === "HALF_DAY" ? HALF_DAY_MINUTES
        : 0;
  const note = input.note?.trim() || null;

  // Guard on: a reason, never your own day, and someone else checks it (the
  // day goes to the review list flagged as entered by hand).
  let review: { flagged: boolean; flagReason: string | null; markedById: string | null; flagClearedAt: null; flagClearedById: null; flagClearNote: null } | null = null;
  if (await attendanceGuardOn()) {
    if (emp.userId === u!.id) return { success: false, error: "You can't enter your own attendance. Ask someone else in HR or Management." };
    if (!note || note.length < 5) return { success: false, error: "Say why you're entering this day by hand." };
    const marker = await prisma.user.findUnique({ where: { id: u!.id }, select: { name: true } });
    review = {
      flagged: true, flagReason: `Entered by hand by ${marker?.name ?? "HR"}: “${note.slice(0, 200)}”`, markedById: u!.id,
      flagClearedAt: null, flagClearedById: null, flagClearNote: null,
    };
  }

  const rec = await prisma.attendanceRecord.upsert({
    where: { employeeId_date: { employeeId: emp.id, date } },
    create: {
      employeeId: emp.id, date, status, workedMinutes,
      source: "MANUAL", note, flagged: false, flagReason: null,
      ...(review ?? {}),
    },
    update: {
      status, workedMinutes, source: "MANUAL", note, flagged: false, flagReason: null,
      ...(review ?? {}),
    },
  });
  await prisma.activityLog.create({
    data: { action: "ATTENDANCE_MANUAL_MARK", entityType: "ATTENDANCE", entityId: rec.id, userId: u!.id, changes: { status, note } },
  });
  revalidatePath("/people/attendance");
  return { success: true, data: { id: rec.id } };
}
