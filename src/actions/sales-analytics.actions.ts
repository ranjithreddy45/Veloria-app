"use server";

// ============================================================
// Sales Analytics — dashboard + reports aggregation engine
// ------------------------------------------------------------
// Mirrors the BD analytics engine (acq-analytics.actions.ts) on the sales side:
// Leads → Site visits → Quotations → Advance → Bookings, plus upsell and the
// Velos sales-score leaderboard. Filtered by {rangeKey,from,to,employeeIds}.
// Additive: no schema change, reads existing data. Money = rupees.
//
// "Booking closed" = a lead closed in the range, credited to its owner and
// worth its own value (closed-deals.server.ts), whenever the lead came in or
// the booking was typed.
//
// TERMINOLOGY: "Enquiry" = Contact (nav → /contacts); "Lead" = Lead (nav →
// /leads); an enquiry later becomes a lead. The `enquiries*` fields below are
// historical misnomers — they all count LEAD rows, and are kept under those
// names because /sales/reports reads them. The two honestly-named headline
// counts are `totals.leadsCreated` and `totals.enquiriesCreated`.
// ============================================================

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { closedDealsIn, lostDaysIn } from "@/app/(dashboard)/sales/reports/_lib/closed-deals.server";
import { bookingSellers } from "@/lib/crm/booking-seller.server";
import { wonLeadsIn } from "@/lib/crm/closed-days.server";
import { istDayKey } from "@/lib/crm/ist-month";
import { hasPermission } from "@/lib/permissions";
import { isVenueScopedRole } from "@/lib/roles";
import { resolveBdRange, type BdRangeKey } from "@/lib/acq/analytics-range";

type Result<T> = { success: true; data: T } | { success: false; error: string };

async function requireSales() {
  const session = await auth();
  const user = session?.user as { id: string; role?: string } | undefined;
  if (!user?.id) return null;
  const r = user.role ?? "";
  // CRM venue scope: company-wide sales revenue, advance collected and per-rep
  // figures. A venue-scoped CRM holds leads:read but must not reach these.
  if (isVenueScopedRole(r)) return null;
  const ok = r === "SUPER_ADMIN" || r === "ADMIN" || hasPermission(r, "leads:read") || hasPermission(r, "bookings:read");
  return ok ? user : null;
}

// Campaign = digital / paid / portal channels; cold = walk-in / phone / email /
// referral / other. Not exported (use-server rule).
const CAMPAIGN_SOURCES = new Set([
  "WEBSITE", "SOCIAL_MEDIA", "ADVERTISEMENT", "FACEBOOK_ADS", "GOOGLE_ADS",
  "INDIAMART", "JUSTDIAL", "WEDMEGOOD", "INSTAGRAM", "WHATSAPP",
]);

const SOURCE_LABEL: Record<string, string> = {
  WEBSITE: "Website", REFERRAL: "Referral", SOCIAL_MEDIA: "Social media", WALK_IN: "Walk-in",
  PHONE_INQUIRY: "Phone", EMAIL: "Email", EVENT: "Event", PARTNER: "Partner", ADVERTISEMENT: "Advertisement",
  FACEBOOK_ADS: "Facebook Ads", GOOGLE_ADS: "Google Ads", INDIAMART: "IndiaMART", JUSTDIAL: "JustDial",
  WEDMEGOOD: "WedMeGood", INSTAGRAM: "Instagram", WHATSAPP: "WhatsApp", OTHER: "Other",
};

const num = (x: unknown) => Number(x ?? 0) || 0;

export interface SalesEmployeeMetrics {
  userId: string;
  name: string;
  enquiriesCold: number;
  enquiriesCampaign: number;
  enquiriesTotal: number;
  siteVisits: number;
  quotationsSent: number;
  paymentLinksSent: number;
  advanceCollected: number;
  bookingsConfirmed: number;
  bookingsLost: number;
  upsellValue: number;
  revenue: number;
  salesScore: number;
}

export interface SalesRangeParams {
  rangeKey?: BdRangeKey;
  from?: string | null;
  to?: string | null;
  employeeIds?: string[] | null;
}

// ------------------------------------------------------------
// Sales executives (for the employee filter)
// ------------------------------------------------------------
export async function getSalesExecutives(): Promise<Result<{ id: string; name: string }[]>> {
  const user = await requireSales();
  if (!user) return { success: false, error: "Unauthorized" };

  const [byRole, leadOwners] = await Promise.all([
    prisma.user.findMany({ where: { role: { in: ["SALES_EXEC", "SALES_HEAD"] }, isActive: true }, select: { id: true, name: true } }),
    prisma.lead.findMany({ where: { deletedAt: null, assignedToId: { not: null } }, distinct: ["assignedToId"], select: { assignedTo: { select: { id: true, name: true } } } }),
  ]);

  const map = new Map<string, string>();
  for (const u of byRole) map.set(u.id, u.name ?? "Unnamed");
  for (const r of leadOwners) if (r.assignedTo) map.set(r.assignedTo.id, r.assignedTo.name ?? "Unnamed");

  const list = [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  return { success: true, data: list };
}

// ------------------------------------------------------------
// Main analytics aggregate
// ------------------------------------------------------------
export async function getSalesAnalytics(params: SalesRangeParams): Promise<Result<unknown>> {
  const user = await requireSales();
  if (!user) return { success: false, error: "Unauthorized" };

  const range = resolveBdRange(params.rangeKey ?? "month", params.from, params.to);
  const inRange = { gte: range.start, lte: range.end };
  const empIds = params.employeeIds && params.employeeIds.length ? params.employeeIds : null;
  const empSet = empIds ? new Set(empIds) : null;

  // Goal-gradient "beat last month": when viewing the current month, also fetch
  // the value closed last month so the UI can show the remaining gap.
  // resolveBdRange("month") anchored 1ms before this month's IST start resolves
  // to the previous IST month window. Null for any other range.
  const prevMonthRange = range.key === "month" ? resolveBdRange("month", null, null, new Date(range.start.getTime() - 1)) : null;

  const [leads, siteVisits, quotes, payLinks, payments, closedDeals, lostDays, allLostBookings, lostLeads, velos, lastMonthDeals, enquiriesCreated] = await Promise.all([
    prisma.lead.findMany({ where: { deletedAt: null, createdAt: inRange, ...(empIds ? { assignedToId: { in: empIds } } : {}) }, select: { source: true, status: true, assignedToId: true, createdById: true } }),
    prisma.siteVisitBooking.findMany({ where: { status: "COMPLETED", completedAt: inRange, ...(empIds ? { assignedToId: { in: empIds } } : {}) }, select: { assignedToId: true } }),
    prisma.salesQuotation.findMany({ where: { status: "SENT", sentAt: inRange, ...(empIds ? { sentById: { in: empIds } } : {}) }, select: { sentById: true, createdById: true } }),
    prisma.quoteShareLink.findMany({ where: { paymentLinkUrl: { not: null }, createdAt: inRange, ...(empIds ? { createdById: { in: empIds } } : {}) }, select: { createdById: true } }),
    prisma.payment.findMany({ where: { status: "COMPLETED", paidAt: inRange }, select: { amount: true, invoice: { select: { id: true, bookingId: true } } } }),
    closedDealsIn(inRange, empIds),
    lostDaysIn(inRange, empIds),
    prisma.booking.findMany({ where: { status: "CANCELLED", updatedAt: inRange }, select: { id: true, totalAmount: true } }),
    prisma.lead.findMany({ where: { deletedAt: null, status: "LOST", updatedAt: inRange, ...(empIds ? { assignedToId: { in: empIds } } : {}) }, select: { lostReason: true, estimatedValue: true } }),
    prisma.velosLedger.findMany({ where: { awardedAt: inRange, ...(empIds ? { userId: { in: empIds } } : {}) }, select: { userId: true, points: true } }),
    prevMonthRange ? wonLeadsIn({ gte: prevMonthRange.start, lte: prevMonthRange.end }, { ownerIds: empIds }) : Promise.resolve(null),
    // True enquiry count = Contact rows (nav "Enquiry" → /contacts). Distinct from
    // `leads` above, which are Lead rows. NOTE: Contact has no creator/owner column,
    // so this honours the date range ONLY — the employee filter cannot be applied
    // without inventing an ownership link. `deletedAt: null` matches the /contacts
    // list, which excludes soft-deleted enquiries.
    prisma.contact.count({ where: { createdAt: inRange, deletedAt: null } }),
  ]);

  // Finance types most bookings in: the credit goes to who sold them.
  const sellers = await bookingSellers([
    ...allLostBookings.map((b) => b.id),
    ...payments.flatMap((p) => p.invoice?.bookingId ?? []),
  ]);
  const inFilter = (id: string | undefined) => !empSet || (!!id && empSet.has(id));
  const lostBookings = allLostBookings.filter((b) => inFilter(sellers.get(b.id)));
  const lastMonthRevenue: number | null = lastMonthDeals ? lastMonthDeals.reduce((n, d) => n + d.value, 0) : null;

  const rows = new Map<string, SalesEmployeeMetrics>();
  const ensure = (id: string | null | undefined): SalesEmployeeMetrics | null => {
    if (!id) return null;
    if (empSet && !empSet.has(id)) return null;
    let r = rows.get(id);
    if (!r) {
      r = { userId: id, name: "", enquiriesCold: 0, enquiriesCampaign: 0, enquiriesTotal: 0, siteVisits: 0, quotationsSent: 0, paymentLinksSent: 0, advanceCollected: 0, bookingsConfirmed: 0, bookingsLost: 0, upsellValue: 0, revenue: 0, salesScore: 0 };
      rows.set(id, r);
    }
    return r;
  };

  const sourceCounts = new Map<string, number>();
  for (const l of leads) {
    const owner = l.assignedToId ?? l.createdById;
    const r = ensure(owner);
    sourceCounts.set(l.source, (sourceCounts.get(l.source) ?? 0) + 1);
    if (r) { r.enquiriesTotal++; if (CAMPAIGN_SOURCES.has(l.source)) r.enquiriesCampaign++; else r.enquiriesCold++; }
  }
  for (const s of siteVisits) { const r = ensure(s.assignedToId); if (r) r.siteVisits++; }
  for (const q of quotes) { const r = ensure(q.sentById ?? q.createdById); if (r) r.quotationsSent++; }
  for (const p of payLinks) { const r = ensure(p.createdById); if (r) r.paymentLinksSent++; }

  // Who sold what an invoice is for: the owner of its quotation's lead.
  const invoiced = await prisma.salesQuotation.findMany({
    where: { invoiceId: { in: payments.map((p) => p.invoice.id) }, leadId: { not: null } },
    orderBy: { createdAt: "asc" },
    select: { invoiceId: true, lead: { select: { assignedToId: true } } },
  });
  const invoiceSellers = new Map(invoiced.map((q) => [q.invoiceId, q.lead?.assignedToId ?? undefined]));
  const salesIds = new Set((await prisma.user.findMany({ where: { role: { in: ["SALES_EXEC", "SALES_HEAD"] } }, select: { id: true } })).map((u) => u.id));

  let advanceTotal = 0;
  const advanceBookingIds = new Set<string>();
  for (const p of payments) {
    const owner = invoiceSellers.get(p.invoice.id) ?? (p.invoice.bookingId ? sellers.get(p.invoice.bookingId) : undefined);
    const amt = num(p.amount);
    // With an employee filter the total is theirs alone. Without one it is every
    // payment, also the few whose seller is not recorded anywhere.
    const r = ensure(owner);
    if (r) r.advanceCollected += amt;
    if (inFilter(owner)) {
      advanceTotal += amt;
      if (p.invoice?.bookingId) advanceBookingIds.add(p.invoice.bookingId);
    }
  }

  let revenueBooked = 0, upsellTotal = 0;
  for (const d of closedDeals) {
    const r = ensure(d.ownerId);
    revenueBooked += d.value;
    upsellTotal += d.upsell;
    if (r) { r.bookingsConfirmed++; r.upsellValue += d.upsell; r.revenue += d.value; }
  }

  let lostValue = 0;
  for (const b of lostBookings) { const r = ensure(sellers.get(b.id)); if (r) r.bookingsLost++; lostValue += num(b.totalAmount); }

  const lossReasonAgg = new Map<string, { count: number; value: number }>();
  for (const l of lostLeads) {
    const key = (l.lostReason?.trim() || "Unspecified");
    const cur = lossReasonAgg.get(key) ?? { count: 0, value: 0 };
    cur.count++; cur.value += num(l.estimatedValue); lossReasonAgg.set(key, cur);
  }

  // Points alone do not make someone a salesperson: finance earns them for payments.
  for (const p of velos) { const r = rows.get(p.userId) ?? (salesIds.has(p.userId) ? ensure(p.userId) : null); if (r) r.salesScore += p.points; }

  // Names
  const ids = [...rows.keys()];
  if (ids.length) {
    const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    const nameMap = new Map(users.map((u) => [u.id, u.name ?? "Unnamed"]));
    for (const r of rows.values()) r.name = nameMap.get(r.userId) ?? "Unknown";
  }
  const employees = [...rows.values()].sort((x, y) => y.enquiriesTotal - x.enquiriesTotal);

  // India days from the lead coming in to closing. A lead typed in after it closed has no such time.
  const daysToClose = closedDeals.map((d) => (Date.parse(istDayKey(d.closedAt)) - Date.parse(istDayKey(d.createdAt))) / 86400000).filter((n) => n >= 0);
  const avgDaysEnquiryToBooking = daysToClose.length ? Math.round((daysToClose.reduce((s, d) => s + d, 0) / daysToClose.length) * 10) / 10 : null;

  const sum = (f: (r: SalesEmployeeMetrics) => number) => employees.reduce((s, r) => s + f(r), 0);
  const totals = {
    enquiriesCold: sum((r) => r.enquiriesCold), enquiriesCampaign: sum((r) => r.enquiriesCampaign), enquiriesTotal: sum((r) => r.enquiriesTotal),
    siteVisits: sum((r) => r.siteVisits), quotationsSent: sum((r) => r.quotationsSent), paymentLinksSent: sum((r) => r.paymentLinksSent),
    advanceCollected: advanceTotal, bookingsConfirmed: closedDeals.length, bookingsLost: lostBookings.length,
    upsellValue: upsellTotal, salesScore: sum((r) => r.salesScore), revenueBooked, lostValue,
    // Two unambiguous headline counts. `enquiriesTotal`/`enquiriesCold`/
    // `enquiriesCampaign` above are Lead-derived (kept as-is: /sales/reports reads
    // them); these two name what they actually count.
    leadsCreated: leads.length,   // Lead rows: createdAt in range + assignedToId in empIds
    enquiriesCreated,             // Contact rows: createdAt in range only (no owner column)
  };

  // Funnel (cross-stage counts in range)
  const funnel = [
    // Label says "Leads" because this stage counts Lead rows. Key kept as
    // "enquiries" for stability (other consumers may match on it).
    { key: "enquiries", label: "Leads", count: leads.length },
    { key: "siteVisit", label: "Site Visit Done", count: siteVisits.length },
    { key: "quotation", label: "Quotation Sent", count: quotes.length },
    { key: "advance", label: "Advance Collected", count: advanceBookingIds.size },
    { key: "confirmed", label: "Bookings Closed", count: closedDeals.length },
    { key: "lost", label: "Lost or Cancelled", count: lostBookings.length + lostLeads.length },
  ];

  const leadSources = [...sourceCounts.entries()].map(([source, count]) => ({ source, label: SOURCE_LABEL[source] ?? source, count })).sort((a, b) => b.count - a.count);
  const lossReasons = [...lossReasonAgg.entries()].map(([reason, v]) => ({ reason, label: reason, count: v.count, value: v.value })).sort((a, b) => b.count - a.count);
  const leaderboard = [...employees].map((r) => ({ userId: r.userId, name: r.name, salesScore: r.salesScore })).sort((a, b) => b.salesScore - a.salesScore);

  // Two different groups (closed in the range, arrived in the range), so it can
  // pass 100%. The page says what is divided by what.
  const enquiryToBooking = totals.enquiriesTotal ? totals.bookingsConfirmed / totals.enquiriesTotal : null;
  const closed = totals.bookingsConfirmed + lostDays.length;
  const winRate = closed ? totals.bookingsConfirmed / closed : 0;
  const avgUpsellPerBooking = totals.bookingsConfirmed ? Math.round(totals.upsellValue / totals.bookingsConfirmed) : 0;

  return {
    success: true,
    data: {
      range: { key: range.key, label: range.label, from: range.fromDate, to: range.toDate },
      totals, employees, leaderboard, leadSources, funnel, lossReasons,
      conversion: { enquiryToBooking, winRate }, avgDaysEnquiryToBooking, avgUpsellPerBooking,
      lastMonthRevenue,
    },
  };
}
