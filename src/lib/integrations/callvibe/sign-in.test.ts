import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MOCK_AUTH_PUBLIC_KEY, MOCK_CREDENTIALS, startMockCallVibe, type MockCallVibe } from "./mock-callvibe-server";
import { SIGN_IN_MOVED_MESSAGE, listCalls } from "../callvibe";
import { upsertLeadByPhone, resetCallVibeThrottle } from "./write-client";

// CallVibe retired POST /auth/signin around 20 Nov 2026 and now signs in through
// Supabase, the way its own web app does. These pin both the new path and the
// message an operator sees when the two settings are missing.

let server: MockCallVibe;
const creds = (password = MOCK_CREDENTIALS.password) => ({
  baseUrl: server.baseUrl,
  email: MOCK_CREDENTIALS.email,
  password,
});

beforeEach(async () => {
  server = await startMockCallVibe();
  server.retireLegacySignIn();
  resetCallVibeThrottle();
  process.env.CALLVIBE_PUSH_MIN_INTERVAL_MS = "0";
});

afterEach(async () => {
  delete process.env.CALLVIBE_SUPABASE_URL;
  delete process.env.CALLVIBE_SUPABASE_ANON_KEY;
  delete process.env.CALLVIBE_PUSH_MIN_INTERVAL_MS;
  await server.close();
});

function useSupabase() {
  process.env.CALLVIBE_SUPABASE_URL = `${server.baseUrl}/`;
  process.env.CALLVIBE_SUPABASE_ANON_KEY = MOCK_AUTH_PUBLIC_KEY;
}

describe("CallVibe sign-in", () => {
  it("signs in through Supabase and reads calls with that token, oldest first", async () => {
    useSupabase();
    server.setCalls([{ id: "c1", phone: "+919876543210", startTime: "2026-12-16T10:00:00Z", duration: 30 }]);

    const res = await listCalls(creds(), { startDate: "2026-12-16", sortBy: "startTime", sortDir: "asc" });

    expect(res.success).toBe(true);
    expect(res.data?.rawCount).toBe(1);
    const signIn = server.requests.find((r) => r.path === "/auth/v1/token")!;
    expect(signIn.query).toContain("grant_type=password");
    expect(signIn.body).toEqual({ email: MOCK_CREDENTIALS.email, password: MOCK_CREDENTIALS.password });
    const read = server.requests.find((r) => r.path === "/calls")!;
    expect(read.authorization).toBe("Bearer mock-token-1");
    expect(read.query).toContain("sort_by=startTime");
    expect(read.query).toContain("sort_dir=asc");
    expect(server.requests.some((r) => r.path === "/auth/signin")).toBe(false);
  });

  it("reports a wrong password in CallVibe's words", async () => {
    useSupabase();
    const res = await listCalls(creds("wrong"), {});
    expect(res.success).toBe(false);
    expect(res.error).toBe("Invalid login credentials");
  });

  it("says the sign-in moved, not 'Not Found', when the settings are missing", async () => {
    const res = await listCalls(creds(), {});
    expect(res.success).toBe(false);
    expect(res.error).toBe(SIGN_IN_MOVED_MESSAGE);
  });

  it("lead pushes use the same sign-in", async () => {
    useSupabase();
    const r = await upsertLeadByPhone(creds(), "+919876543210", { name: "Rahul" });
    expect(r.ok).toBe(true);
    expect(server.leads.size).toBe(1);
  });

  it("lead pushes say the sign-in moved when the settings are missing", async () => {
    const r = await upsertLeadByPhone(creds(), "+919876543210", { name: "Rahul" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.message).toBe(SIGN_IN_MOVED_MESSAGE);
  });
});
