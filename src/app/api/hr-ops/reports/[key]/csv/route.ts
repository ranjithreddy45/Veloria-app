import { getReportCsv } from "@/actions/hr-ops-reports.actions";

// ============================================================
// GET /api/hr-ops/reports/[key]/csv?range=MONTH:2026-12 — the report as CSV
// (UTF-8 with BOM, CRLF; Excel opens it, D153). Built for the person who asks,
// with their permissions; the download is logged (spec 2.1). Ids only in the
// address.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRIVATE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const range = new URL(request.url).searchParams.get("range") ?? undefined;
  const r = await getReportCsv(key, range);
  if (!r.success) return new Response(r.error, { status: r.error === "Not signed in." ? 401 : 404, headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(r.data.csv, { headers: { ...PRIVATE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${r.data.filename.replace(/[^\w.-]/g, "_")}"` } });
}
