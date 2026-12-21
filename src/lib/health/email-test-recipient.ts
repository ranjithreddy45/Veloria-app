// Who may receive a test mail from /api/health/email (see that route's header).
// Pure apart from reading HEALTH_EMAIL_TEST_ALLOWLIST.

export function testAllowlist(): Set<string> {
  return new Set(
    (process.env.HEALTH_EMAIL_TEST_ALLOWLIST ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export type Caller = { kind: "admin"; email: string | null } | { kind: "cron" };

/** Where a requested test mail may go, or why not. */
export function testRecipient(requested: string, caller: Caller, allowed: Set<string>): { to: string } | { error: string } {
  const want = requested.trim().toLowerCase();
  if (caller.kind === "admin") {
    if ((want === "1" || want === "me" || want === caller.email) && caller.email) return { to: caller.email };
    if (allowed.has(want)) return { to: want };
    return { error: "A test mail goes only to your own address, or to one listed in HEALTH_EMAIL_TEST_ALLOWLIST. Use ?test=1." };
  }
  if (allowed.has(want)) return { to: want };
  return { error: "That address is not in HEALTH_EMAIL_TEST_ALLOWLIST." };
}
