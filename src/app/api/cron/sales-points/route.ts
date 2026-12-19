import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { settleSalesPoints } from "@/lib/crm/sales-points.server";
import { withCronLease } from "@/lib/cron/lease";

// Hourly: pays the points for quotations, site visits and advances
// (src/lib/crm/sales-points.server.ts). Safe to repeat. FREQUENT lane.
export async function GET(request: Request) {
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
    const run = await withCronLease("job:sales-points", 5 * 60 * 1000, () => settleSalesPoints());
    if (!run.ran) return NextResponse.json({ success: true, skipped: "Another run is in progress" });
    return NextResponse.json({ success: true, ...run.value });
  } catch (e) {
    console.error("[CRON_SALES_POINTS_ERROR]", e);
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
