import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { withCronLease } from "@/lib/cron/lease";
import { sendFixListPreviewNow } from "@/lib/fix-list/run.server";

export const maxDuration = 120;

// ============================================================
// CRM fix list — preview on demand (docs/fix-list/SPEC.md)
// ============================================================
// Re-checks everything now and emails the combined preview (what each person
// would get at 10 AM) ONLY to FIX_LIST_PREVIEW_TO. Never a bell, WhatsApp or
// staff email; never marks anything as reminded. Needs FIX_LIST_MODE preview or on.
//   POST /api/cron/fix-list-preview   Authorization: Bearer <CRON_SECRET>
// Answers with counts only (no names).

export async function POST(request: Request) {
  const authHeader = request.headers.get("authorization");
  const expected = `Bearer ${process.env.CRON_SECRET}`;
  if (
    !authHeader ||
    !process.env.CRON_SECRET ||
    authHeader.length !== expected.length ||
    !timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected))
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    // Same lease as the fast lane's fix-list run, so the two syncs never overlap.
    const run = await withCronLease("job:fix-list", 4 * 60 * 1000, () => sendFixListPreviewNow());
    if (!run.ran) return NextResponse.json({ success: false, skipped: "The fix list is running right now; try again in a few minutes" }, { status: 409 });
    const r = run.value;
    return NextResponse.json({
      success: !r.skipped && r.failed === 0,
      mode: r.mode,
      ...(r.skipped ? { skipped: r.skipped } : {}),
      people: r.people,
      items: r.items,
      emails: r.emails,
      failed: r.failed,
      checks: r.checks,
    });
  } catch (e) {
    console.error("[CRON_FIX_LIST_PREVIEW_ERROR]", e);
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
