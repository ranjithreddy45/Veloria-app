import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { sessionAllows } from "@/lib/permission-claims";
import { isStaffRole } from "@/lib/roles";
import { getMonthlyTransactions } from "@/actions/finance-monthly.actions";
import { VENDOR_PAYMENT_STATUS_LABEL } from "@/lib/finance/vendor-payment-status";
import { buildCsv, resolveMonthKey, type CsvValue } from "@/app/(dashboard)/finance/monthly/_lib/monthly";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ============================================================
// GET /api/finance/monthly?m=2026-12 — the month's money movements as CSV:
// customer receipts (in), customer refunds (out) and vendor payments (out),
// one row each, dates as India days. Same figures as /finance/monthly.
//
// AUTH: a staff login with finance:read (override-aware, like middleware).
// Every export is written to the activity log (it carries client names).
// ============================================================

const json = (status: number, error: string) =>
  new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return json(401, "Please sign in.");
  if (!isStaffRole(session.user.role) || !sessionAllows(session, "finance:read")) {
    return json(403, "You don't have access to Finance.");
  }

  const raw = new URL(req.url).searchParams.get("m");
  const monthKey = resolveMonthKey(raw, new Date());
  const res = await getMonthlyTransactions(monthKey);
  if (!res.success) return json(400, res.error);
  const d = res.data;

  const header = [
    "Type", "Date", "Party", "Event", "Event date", "Service", "Mode", "Reference / UTR",
    "Receipt / bill no.", "Invoice no.", "Money in (INR)", "Money out (INR)", "Bill status after payment",
  ];
  type Row = { day: string; order: number; cells: CsvValue[] };
  const rows: Row[] = [];

  for (const r of d.receipts) {
    rows.push({
      day: r.day, order: 0,
      cells: ["Customer receipt", r.day, r.clientName, r.eventName, null, null, r.method, r.reference, r.receiptNumber, r.invoiceNumber, r.amount, null, null],
    });
  }
  for (const r of d.refunds) {
    rows.push({
      day: r.day, order: 1,
      cells: ["Customer refund", r.day, r.clientName, r.eventName, null, null, r.method, r.reference, r.receiptNumber, r.invoiceNumber, null, r.amount, null],
    });
  }
  for (const v of d.vendorPayments) {
    const status = v.billStatus ? `${VENDOR_PAYMENT_STATUS_LABEL[v.billStatus]} — ${v.billStatusLine}` : v.billStatusLine;
    rows.push({
      day: v.paidDay ?? "", order: 2,
      cells: [
        v.isAdvance ? "Vendor advance" : "Vendor payment", v.paidDay, v.vendorName, v.eventName, v.eventDay, v.service,
        v.mode, v.reference, v.billNumber, null, null, v.amount, status,
      ],
    });
  }
  rows.sort((a, b) => a.day.localeCompare(b.day) || a.order - b.order);

  const t = d.totals;
  const csvRows: CsvValue[][] = rows.map((r) => r.cells);
  csvRows.push([]);
  csvRows.push(["Total customer receipts", null, null, null, null, null, null, null, null, null, t.moneyIn, null, null]);
  csvRows.push(["Total customer refunds", null, null, null, null, null, null, null, null, null, null, t.refundsOut, null]);
  csvRows.push(["Total paid to vendors", null, null, null, null, null, null, null, null, null, null, t.vendorOut, null]);
  csvRows.push(["Net (in minus out)", null, null, null, null, null, null, null, null, null, t.net, null, null]);
  if (d.truncated) csvRows.push(["Note: this month has more rows than the export limit; some rows are missing."]);

  const csv = buildCsv(header, csvRows);

  await prisma.activityLog
    .create({
      data: {
        action: "FINANCE_MONTHLY_EXPORT",
        entityType: "FINANCE_MONTH",
        entityId: d.monthKey,
        userId: session.user.id,
        changes: { month: d.monthKey, rowCount: rows.length },
      },
    })
    .catch((e) => console.error("[FINANCE_MONTHLY_EXPORT_LOG_ERROR]", e instanceof Error ? e.message : e));

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="veloria-transactions-${d.monthKey}.csv"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
