import { describe, expect, it, vi } from "vitest";

// A bad signature marks only a checkout still in flight as failed, never a
// payment that already completed.
const { updateMany, applyCapture } = vi.hoisted(() => ({ updateMany: vi.fn(), applyCapture: vi.fn() }));
vi.mock("@/../auth", () => ({ auth: async () => ({ user: { id: "u-1", role: "CLIENT" } }) }));
vi.mock("@/lib/prisma", () => ({ prisma: { payment: { updateMany } } }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: () => ({ success: true }), rateLimitResponse: vi.fn() }));
vi.mock("@/lib/hr/geo", () => ({ clientIpOfHeaders: () => "127.0.0.1" }));
vi.mock("@/lib/payments/apply-capture", () => ({ applyRazorpayCapture: applyCapture }));
vi.mock("@/lib/payments/razorpay-creds", () => ({ razorpayKeySecret: () => "rzp_test_secret" }));

import { POST } from "./route";

describe("POST /api/payments/verify with a bad signature", () => {
  it("fails only a PENDING payment and credits nothing", async () => {
    const req = new Request("http://localhost/api/payments/verify", {
      method: "POST",
      body: JSON.stringify({ razorpay_order_id: "order_paid", razorpay_payment_id: "pay_x", razorpay_signature: "forged-signature", invoiceId: "inv-1" }),
    });
    const res = await POST(req as never);
    expect(res.status).toBe(400);
    expect(updateMany).toHaveBeenCalledWith({ where: { razorpayOrderId: "order_paid", status: "PENDING" }, data: { status: "FAILED" } });
    expect(applyCapture).not.toHaveBeenCalled();
  });
});
