import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { clientIpOfHeaders } from "@/lib/hr/geo";
import { applyRazorpayCapture } from "@/lib/payments/apply-capture";
import { razorpayKeySecret } from "@/lib/payments/razorpay-creds";

// ============================================================
// POST: Verify Razorpay Payment
// ============================================================

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    // Rate limit: 10 payment verification requests per minute per user
    const identifier = session?.user?.id || clientIpOfHeaders(request.headers) || "anonymous";
    const rateCheck = checkRateLimit(`payment-verify:${identifier}`, { maxRequests: 10, windowSeconds: 60 });
    if (!rateCheck.success) {
      return rateLimitResponse(rateCheck.resetIn);
    }

    const body = await request.json();
    const {
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature,
      invoiceId,
    } = body;

    if (
      !razorpay_payment_id ||
      !razorpay_order_id ||
      !razorpay_signature ||
      !invoiceId
    ) {
      return NextResponse.json(
        { success: false, error: "Missing required fields" },
        { status: 400 }
      );
    }

    // Verify payment signature (length-guarded timing-safe compare — matches every
    // other Razorpay verify path; a plain !== is a timing side-channel on the money path).
    const generatedSignature = crypto
      .createHmac("sha256", razorpayKeySecret() ?? "")
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");
    const sigBuf = Buffer.from(generatedSignature);
    const givenBuf = Buffer.from(razorpay_signature);
    const signatureValid = sigBuf.length === givenBuf.length && crypto.timingSafeEqual(sigBuf, givenBuf);

    if (!signatureValid) {
      // Mark a checkout still in flight as failed — never one that already
      // completed (a bad signature must not undo a paid receipt).
      await prisma.payment.updateMany({
        where: { razorpayOrderId: razorpay_order_id, status: "PENDING" },
        data: { status: "FAILED" },
      });

      return NextResponse.json(
        { success: false, error: "Invalid payment signature" },
        { status: 400 }
      );
    }

    // Idempotently + atomically credit the payment's OWN invoice. We ignore the
    // caller-supplied `invoiceId` for the financial write (it could point at
    // another tenant's invoice) — the helper uses payment.invoiceId — but if it
    // was supplied and disagrees, reject as a tamper signal.
    const applied = await applyRazorpayCapture({
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
    });
    if (!applied.ok) {
      return NextResponse.json({ success: false, error: applied.error }, { status: 404 });
    }
    if (invoiceId && invoiceId !== applied.invoiceId) {
      return NextResponse.json(
        { success: false, error: "Invoice mismatch for this payment" },
        { status: 400 }
      );
    }

    return NextResponse.json({ success: true, data: { invoiceId: applied.invoiceId } });
  } catch (error) {
    console.error("[RAZORPAY_VERIFY_ERROR]", error);
    return NextResponse.json(
      { success: false, error: "Failed to verify payment" },
      { status: 500 }
    );
  }
}
