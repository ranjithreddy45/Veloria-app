import { NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { auth } from "@/../auth";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { isValidCronSecret } from "@/lib/cron-auth";
import { testAllowlist, testRecipient, type Caller } from "@/lib/health/email-test-recipient";

export const dynamic = "force-dynamic";

// ============================================================
// Email diagnostics: is SMTP configured, does the connection verify, and
// (optionally) send one test message.
//
// Locked down (21 Dec 2026). It used to answer anyone: `?test=<address>` sent
// a mail from the company account to any address, and the response showed part
// of the SMTP username and raw SMTP errors. Now:
//  • only a signed-in SUPER_ADMIN / ADMIN, or a caller with the CRON_SECRET
//    bearer, gets an answer — everyone else a bare 401/403, no diagnostics;
//  • a test mail goes only to the signed-in admin's own address
//    (`?test=1` or `?test=<their address>`) or to an address listed in
//    HEALTH_EMAIL_TEST_ALLOWLIST (comma-separated). Nothing else is sent.
// ============================================================

const ADMIN_ROLES = new Set(["SUPER_ADMIN", "ADMIN"]);

async function who(request: Request): Promise<Caller | "unauthenticated" | "forbidden"> {
  if (isValidCronSecret(request.headers.get("authorization"))) return { kind: "cron" };
  const session = await auth();
  const user = session?.user as { id?: string; role?: string; email?: string | null } | undefined;
  if (!user?.id) return "unauthenticated";
  if (!user.role || !ADMIN_ROLES.has(user.role)) return "forbidden";
  return { kind: "admin", email: user.email?.trim().toLowerCase() || null };
}

export async function GET(request: Request) {
  const caller = await who(request);
  if (caller === "unauthenticated") return NextResponse.json({ ok: false }, { status: 401 });
  if (caller === "forbidden") return NextResponse.json({ ok: false }, { status: 403 });

  const url = new URL(request.url);
  const testTo = url.searchParams.get("test");

  // Ensure env is loaded if running in standalone mode
  if (typeof window === "undefined" && !process.env.SMTP_USER) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("dotenv").config();
    } catch {}
  }

  const smtpUser = process.env.SMTP_USER?.trim() || process.env.GOOGLE_EMAIL?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim() || process.env.GOOGLE_APP_PASSWORD?.trim();
  const smtpHost = process.env.SMTP_HOST?.trim() || "smtp.gmail.com";
  const smtpPort = Number(process.env.SMTP_PORT) || 465;

  const diagnostics = {
    configured: isEmailConfigured(),
    hasSmtpUser: Boolean(smtpUser),
    smtpUserValue: smtpUser ? `${smtpUser.slice(0, 4)}***@${smtpUser.split("@")[1] || ""}` : null,
    hasSmtpPass: Boolean(smtpPass),
    smtpHost,
    smtpPort,
    hasResend: Boolean(process.env.RESEND_API_KEY?.trim()),
    timestamp: new Date().toISOString(),
  };

  let verifyResult: unknown = null;
  if (smtpUser && smtpPass) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: { user: smtpUser, pass: smtpPass },
        connectionTimeout: 8000,
      });
      await transporter.verify();
      verifyResult = { ok: true, message: "SMTP connection verified successfully" };
    } catch (e) {
      verifyResult = {
        ok: false,
        error: e instanceof Error ? e.message : String(e),
        code: (e as Record<string, unknown>).code,
      };
    }
  }

  let sendResult: unknown = null;
  if (testTo) {
    const target = testRecipient(testTo, caller, testAllowlist());
    if ("error" in target) return NextResponse.json({ ok: false, error: target.error, diagnostics, verifyResult }, { status: 400 });
    try {
      sendResult = await sendEmail({
        to: target.to,
        subject: "Veloria Grand Production Email Diagnostic Test",
        html: "<p>This is a live test from the Veloria Grand production server.</p>",
      });
    } catch (e) {
      sendResult = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  return NextResponse.json({
    diagnostics,
    verifyResult,
    sendResult,
  });
}
