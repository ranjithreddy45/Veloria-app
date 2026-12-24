import { beforeEach, describe, expect, it, vi } from "vitest";

// /api/health/email used to email any ?test= address for anyone. These pin the
// lock-down: no session and no cron secret → 401, nothing sent, nothing leaked.

const { authMock, sendEmailMock, createTransportMock } = vi.hoisted(() => ({
  authMock: vi.fn(),
  sendEmailMock: vi.fn(async () => ({ success: true })),
  createTransportMock: vi.fn(() => ({ verify: vi.fn(async () => true) })),
}));

vi.mock("@/../auth", () => ({ auth: authMock }));
vi.mock("@/lib/email", () => ({ isEmailConfigured: () => true, sendEmail: sendEmailMock }));
vi.mock("nodemailer", () => ({ default: { createTransport: createTransportMock } }));

import { GET } from "./route";
import { testRecipient } from "@/lib/health/email-test-recipient";

const req = (qs = "", headers: Record<string, string> = {}) => new Request(`https://app.example/api/health/email${qs}`, { headers });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CRON_SECRET = "s3cret-value";
  process.env.SMTP_USER = "mailer@example.com";
  process.env.SMTP_PASS = "pw";
  delete process.env.HEALTH_EMAIL_TEST_ALLOWLIST;
});

describe("GET /api/health/email", () => {
  it("anonymous ?test= → 401, sends nothing, reveals nothing", async () => {
    authMock.mockResolvedValue(null);
    const res = await GET(req("?test=victim@elsewhere.com"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false });
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(createTransportMock).not.toHaveBeenCalled();
  });

  it("a wrong cron secret is anonymous too", async () => {
    authMock.mockResolvedValue(null);
    const res = await GET(req("?test=x@y.com", { authorization: "Bearer wrong-secret!" }));
    expect(res.status).toBe(401);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("a signed-in non-admin → 403, nothing sent", async () => {
    authMock.mockResolvedValue({ user: { id: "u1", role: "SALES_EXEC", email: "rep@example.com" } });
    const res = await GET(req("?test=1"));
    expect(res.status).toBe(403);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("an admin's test mail goes to their own address only", async () => {
    authMock.mockResolvedValue({ user: { id: "u2", role: "ADMIN", email: "Boss@Example.com" } });
    const res = await GET(req("?test=1"));
    expect(res.status).toBe(200);
    expect(sendEmailMock).toHaveBeenCalledWith(expect.objectContaining({ to: "boss@example.com" }));

    sendEmailMock.mockClear();
    const res2 = await GET(req("?test=someone@else.com"));
    expect(res2.status).toBe(400);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("admins see diagnostics without sending when no ?test", async () => {
    authMock.mockResolvedValue({ user: { id: "u3", role: "SUPER_ADMIN", email: "a@example.com" } });
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect((await res.json()).diagnostics.configured).toBe(true);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("the cron secret may send only to an allowlisted address", async () => {
    authMock.mockResolvedValue(null);
    process.env.HEALTH_EMAIL_TEST_ALLOWLIST = "ops@example.com, monitor@example.com";
    const ok = await GET(req("?test=Monitor@example.com", { authorization: "Bearer s3cret-value" }));
    expect(ok.status).toBe(200);
    expect(sendEmailMock).toHaveBeenCalledWith(expect.objectContaining({ to: "monitor@example.com" }));
    sendEmailMock.mockClear();
    const bad = await GET(req("?test=random@else.com", { authorization: "Bearer s3cret-value" }));
    expect(bad.status).toBe(400);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });
});

describe("testRecipient", () => {
  it("never lets an admin without an email on file send to themselves by guess", () => {
    expect(testRecipient("1", { kind: "admin", email: null }, new Set())).toHaveProperty("error");
  });
});
