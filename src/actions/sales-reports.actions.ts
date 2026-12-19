"use server";

// ============================================================
// Sales Reports — row-level lists (event tracker, revenue & collections,
// payment alerts, lost analysis). Complements sales-analytics.actions.ts.
// ============================================================

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { isVenueScopedRole } from "@/lib/roles";
import { resolveBdRange, type BdRangeKey } from "@/lib/acq/analytics-range";
import { COLLECTIBLE_INVOICE_STATUSES, isCollectibleInvoice, isIssuedInvoice } from "@/lib/finance/issued-invoices";

type Result<T> = { success: true; data: T } | { success: false; error: string };

async function requireSales() {
  const session = await auth();
  const user = session?.user as { id: string; role?: string } | undefined;
  if (!user?.id) return null;
  const r = user.role ?? "";
  // CRM venue scope: company-wide sales reports are not for a venue-scoped user.
  if (isVenueScopedRole(r)) return null;
  const ok = r === "SUPER_ADMIN" || r === "ADMIN" || hasPermission(r, "leads:read") || hasPermission(r, "bookings:read");
  return ok ? user : null;
}

const num = (x: unknown) => Number(x ?? 0) || 0;
const contactName = (c: { firstName: string | null; lastName: string | null } | null) =>
  c ? [c.firstName, c.lastName].filter(Boolean).join(" ") || "—" : "—";
const tierOf = (amt: number) => (amt >= 1_000_000 ? "Luxury" : amt >= 500_000 ? "Premium" : "Standard");

interface Params { rangeKey?: BdRangeKey; from?: string | null; to?: string | null; employeeIds?: string[] | null }

// ------------------------------------------------------------
// Event calendar & booking tracker (upcoming/active bookings)
// ------------------------------------------------------------
export async function getSalesEventTracker(params: { employeeIds?: string[] | null }): Promise<Result<unknown>> {
  const user = await requireSales();
  if (!user) return { success: false, error: "Unauthorized" };
  const empIds = params.employeeIds?.length ? params.employeeIds : null;

  const bookings = await prisma.booking.findMany({
    where: { status: { in: ["HOLD", "TENTATIVE", "CONFIRMED", "IN_PROGRESS"] }, ...(empIds ? { createdById: { in: empIds } } : {}) },
    select: {
      id: true, bookingNumber: true, eventName: true, eventType: true, status: true, date: true, guestCount: true, totalAmount: true,
      venue: { select: { name: true } }, contact: { select: { firstName: true, lastName: true } }, createdBy: { select: { name: true } },
    },
    orderBy: { date: "asc" }, take: 500,
  });

  const ids = bookings.map((b) => b.id);
  const invoices = ids.length
    ? await prisma.invoice.findMany({ where: { bookingId: { in: ids } }, select: { bookingId: true, status: true, totalAmount: true, paidAmount: true, installments: { select: { label: true, status: true, dueDate: true } } } })
    : [];
  // Every invoice on each booking (not just one), read through finance's shared rules below.
  const invByBooking = new Map<string, (typeof invoices)[number][]>();
  for (const inv of invoices) {
    if (!inv.bookingId) continue;
    const list = invByBooking.get(inv.bookingId) ?? [];
    list.push(inv);
    invByBooking.set(inv.bookingId, list);
  }

  const rows = bookings.map((b) => {
    const invs = invByBooking.get(b.id) ?? [];
    // Total and paid over BILLED invoices (isIssuedInvoice): a draft is unsent and a cancelled
    // invoice is void. Until something is billed, the total is the booking's contract value.
    const billed = invs.filter((i) => isIssuedInvoice(i.status));
    const total = billed.reduce((s, i) => s + num(i.totalAmount), 0) || num(b.totalAmount);
    const paid = billed.reduce((s, i) => s + num(i.paidAmount), 0);
    const pctPaid = total > 0 ? Math.round((paid / total) * 100) : 0;
    // The next milestone is one the customer still OWES (isCollectibleInvoice).
    const nextDue = invs
      .filter((i) => isCollectibleInvoice(i.status))
      .flatMap((i) => i.installments)
      .filter((i) => i.status !== "COMPLETED")
      .sort((a, b2) => a.dueDate.getTime() - b2.dueDate.getTime())[0];
    return {
      id: b.id, ref: b.bookingNumber, event: b.eventName, eventType: b.eventType, status: b.status,
      client: contactName(b.contact), eventDate: b.date ? b.date.toISOString() : null,
      hall: b.venue?.name ?? "—", guests: b.guestCount, tier: tierOf(total), total,
      pctPaid, owner: b.createdBy?.name ?? "—",
      nextMilestone: nextDue ? { label: nextDue.label, due: nextDue.dueDate.toISOString() } : null,
    };
  });

  return { success: true, data: { rows, count: rows.length } };
}

// ------------------------------------------------------------
// Revenue & collections (+ payment-milestone view)
// ------------------------------------------------------------
export async function getSalesRevenueCollections(params: Params): Promise<Result<unknown>> {
  const user = await requireSales();
  if (!user) return { success: false, error: "Unauthorized" };
  const range = resolveBdRange(params.rangeKey ?? "month", params.from, params.to);
  const inRange = { gte: range.start, lte: range.end };
  const empIds = params.employeeIds?.length ? params.employeeIds : null;

  // Payment/Installment have no owner column — scope them by the employee filter
  // through invoice → booking.createdById so collections/milestones share the
  // same scope as revenue (which filters on Booking.createdById directly).
  const bookingEmp = empIds ? { booking: { createdById: { in: empIds } } } : {};
  const invoiceEmp = empIds ? { invoice: { booking: { createdById: { in: empIds } } } } : {};
  const [confirmed, payments, openInvoices, installments] = await Promise.all([
    prisma.booking.findMany({ where: { status: "CONFIRMED", createdAt: inRange, ...(empIds ? { createdById: { in: empIds } } : {}) }, select: { totalAmount: true, decorCharges: true, otherServices: true } }),
    prisma.payment.findMany({ where: { status: "COMPLETED", paidAt: inRange, ...invoiceEmp }, select: { amount: true } }),
    // Pending collection: what customers still OWE (isCollectibleInvoice).
    prisma.invoice.findMany({ where: { status: { in: [...COLLECTIBLE_INVOICE_STATUSES] }, ...bookingEmp }, select: { balanceDue: true } }),
    prisma.installment.findMany({ where: { dueDate: inRange, ...invoiceEmp }, select: { label: true, amount: true, status: true } }),
  ]);

  const revenueBooked = confirmed.reduce((s, b) => s + num(b.totalAmount), 0);
  const upsellRevenue = confirmed.reduce((s, b) => s + num(b.decorCharges) + num(b.otherServices), 0);
  const advanceCollected = payments.reduce((s, p) => s + num(p.amount), 0);
  const pendingCollection = openInvoices.reduce((s, i) => s + num(i.balanceDue), 0);

  // Payment milestones — assign each installment to EXACTLY ONE bucket by priority
  // (advance → final → part). Independent regex tests double-counted: e.g. the real
  // "Final balance (20%)" label matched both the final bucket and an advance "20%"
  // test, inflating the advance total. One-installment-one-bucket removes that.
  const milestones = {
    advance: { due: 0, paid: 0, count: 0 },
    part: { due: 0, paid: 0, count: 0 },
    final: { due: 0, paid: 0, count: 0 },
  };
  for (const i of installments) {
    const l = i.label.toLowerCase();
    const key: "advance" | "part" | "final" | null =
      /advance|booking|blocks the slot/.test(l) ? "advance"
      : /final|2 hour|last|balance/.test(l) ? "final"
      : /part|50%|60%|15 day/.test(l) ? "part"
      : null;
    if (!key) continue;
    const b = milestones[key];
    b.due += num(i.amount);
    b.count += 1;
    if (i.status === "COMPLETED") b.paid += num(i.amount);
  }

  return { success: true, data: { revenueBooked, advanceCollected, pendingCollection, upsellRevenue, milestones, range: { label: range.label } } };
}

// ------------------------------------------------------------
// Follow-up & payment alerts (now-based)
// ------------------------------------------------------------
export async function getSalesFollowupAlerts(params: { employeeIds?: string[] | null }): Promise<Result<unknown>> {
  const user = await requireSales();
  if (!user) return { success: false, error: "Unauthorized" };
  const empIds = params.employeeIds?.length ? params.employeeIds : null;
  const now = new Date();
  const endToday = new Date(now); endToday.setHours(23, 59, 59, 999);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 86400000);

  const [overdue, followups, stale] = await Promise.all([
    // Overdue payments: still OWED (isCollectibleInvoice), due date passed, balance remaining
    prisma.invoice.findMany({
      where: { status: { in: [...COLLECTIBLE_INVOICE_STATUSES] }, dueDate: { lt: now }, balanceDue: { gt: 0 }, ...(empIds ? { createdById: { in: empIds } } : {}) },
      select: { id: true, invoiceNumber: true, dueDate: true, balanceDue: true, createdBy: { select: { name: true } }, booking: { select: { eventName: true, contact: { select: { firstName: true, lastName: true } } } } },
      orderBy: { dueDate: "asc" }, take: 200,
    }),
    // Today's scheduled quote follow-ups (Lead.followUpDate)
    prisma.lead.findMany({
      where: { deletedAt: null, followUpDate: { gte: now, lte: endToday }, status: { notIn: ["WON", "LOST"] }, ...(empIds ? { assignedToId: { in: empIds } } : {}) },
      select: { id: true, followUpDate: true, contact: { select: { firstName: true, lastName: true } }, assignedTo: { select: { name: true } } },
      orderBy: { followUpDate: "asc" }, take: 200,
    }),
    // Bookings with balance but no payment activity in 7+ days: still OWED, and not already OVERDUE
    prisma.invoice.findMany({
      where: { status: { in: [...COLLECTIBLE_INVOICE_STATUSES], not: "OVERDUE" }, balanceDue: { gt: 0 }, updatedAt: { lt: sevenDaysAgo }, bookingId: { not: null }, ...(empIds ? { createdById: { in: empIds } } : {}) },
      select: { id: true, invoiceNumber: true, balanceDue: true, updatedAt: true, createdBy: { select: { name: true } }, booking: { select: { eventName: true, contact: { select: { firstName: true, lastName: true } } } } },
      orderBy: { updatedAt: "asc" }, take: 200,
    }),
  ]);

  return {
    success: true,
    data: {
      overdue: overdue.map((i) => ({ id: i.id, ref: i.invoiceNumber, client: contactName(i.booking?.contact ?? null), event: i.booking?.eventName ?? "—", amount: num(i.balanceDue), when: i.dueDate.toISOString(), owner: i.createdBy?.name ?? "—" })),
      followups: followups.map((l) => ({ id: l.id, client: contactName(l.contact), when: l.followUpDate?.toISOString() ?? null, owner: l.assignedTo?.name ?? "—" })),
      stale: stale.map((i) => ({ id: i.id, ref: i.invoiceNumber, client: contactName(i.booking?.contact ?? null), event: i.booking?.eventName ?? "—", amount: num(i.balanceDue), when: i.updatedAt.toISOString(), owner: i.createdBy?.name ?? "—" })),
      counts: { overdue: overdue.length, followups: followups.length, stale: stale.length },
    },
  };
}

// ------------------------------------------------------------
// Lost booking analysis (+ 6-month win-rate trend)
// ------------------------------------------------------------
export async function getSalesLostAnalysis(params: Params): Promise<Result<unknown>> {
  const user = await requireSales();
  if (!user) return { success: false, error: "Unauthorized" };
  const range = resolveBdRange(params.rangeKey ?? "month", params.from, params.to);
  const inRange = { gte: range.start, lte: range.end };
  const empIds = params.employeeIds?.length ? params.employeeIds : null;

  const lostLeads = await prisma.lead.findMany({
    where: { deletedAt: null, status: "LOST", updatedAt: inRange, ...(empIds ? { assignedToId: { in: empIds } } : {}) },
    select: { id: true, lostReason: true, estimatedValue: true, eventType: true, contact: { select: { firstName: true, lastName: true } }, assignedTo: { select: { name: true } }, updatedAt: true },
    orderBy: { updatedAt: "desc" }, take: 500,
  });

  const rows = lostLeads.map((l) => ({
    id: l.id, client: contactName(l.contact), reason: l.lostReason?.trim() || "Unspecified",
    value: num(l.estimatedValue), eventType: l.eventType ?? "—", owner: l.assignedTo?.name ?? "—", lostOn: l.updatedAt.toISOString(),
  }));

  const byReason = new Map<string, { count: number; value: number }>();
  for (const r of rows) { const c = byReason.get(r.reason) ?? { count: 0, value: 0 }; c.count++; c.value += r.value; byReason.set(r.reason, c); }
  const reasons = [...byReason.entries()].map(([reason, v]) => ({ reason, count: v.count, value: v.value })).sort((a, b) => b.count - a.count);

  // 6-month win-rate trend (confirmed vs cancelled bookings by month)
  const now = new Date();
  const sixAgo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
  const [wonB, lostB] = await Promise.all([
    prisma.booking.findMany({ where: { status: "CONFIRMED", createdAt: { gte: sixAgo }, ...(empIds ? { createdById: { in: empIds } } : {}) }, select: { createdAt: true } }),
    prisma.booking.findMany({ where: { status: "CANCELLED", updatedAt: { gte: sixAgo }, ...(empIds ? { createdById: { in: empIds } } : {}) }, select: { updatedAt: true } }),
  ]);
  const mk = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  const tmap = new Map<string, { won: number; lost: number }>();
  for (let i = 0; i < 6; i++) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + i, 1)); tmap.set(mk(d), { won: 0, lost: 0 }); }
  for (const w of wonB) { const e = tmap.get(mk(w.createdAt)); if (e) e.won++; }
  for (const l of lostB) { const e = tmap.get(mk(l.updatedAt)); if (e) e.lost++; }
  const trend = [...tmap.entries()].map(([month, v]) => ({ month, won: v.won, lost: v.lost, winRate: v.won + v.lost ? Math.round((v.won / (v.won + v.lost)) * 100) : 0 }));

  return { success: true, data: { rows, reasons, trend, totalCount: rows.length, totalValue: rows.reduce((s, r) => s + r.value, 0), range: { label: range.label } } };
}
