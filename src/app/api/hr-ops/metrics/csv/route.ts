import { getMetricRecordsCsv } from "@/actions/hr-ops-dashboard.actions";

// ============================================================
// GET /api/hr-ops/metrics/csv?metric=…&range=… — the records one dashboard
// figure counts, as CSV (the same list as /hr-ops/metrics, AC 17). Checked
// and built for the person who asks; the download is logged.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRIVATE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request) {
  const r = await getMetricRecordsCsv(new URL(request.url).search);
  if (!r.success) return new Response(r.error, { status: r.error === "Not signed in." ? 401 : 404, headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(r.data.csv, { headers: { ...PRIVATE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${r.data.filename.replace(/[^\w.-]/g, "_")}"` } });
}
