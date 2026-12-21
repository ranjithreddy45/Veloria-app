import "server-only";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { invoiceVenueIds } from "@/lib/crm-venue/scope";
import { loadSalesHead } from "@/lib/crm/sales-targets.server";
import { istDayKey } from "@/lib/crm/ist-month";
import { istMonthWindow } from "@/lib/home/ist";
import {
  groupCollections,
  overdueSteps,
  paymentSteps,
  summarizeCollections,
  upcomingSteps,
  type CollectionsGroupRow,
  type CollectionsSummary,
  type PaymentStep,
} from "@/lib/finance/collections";

// ============================================================
// Collections: load the invoices and their payment steps. Reads only.
//
// Who sees what (owner, 21 Dec 2026): management and Finance (finance:read)
// and the Head of Sales see every booking; a salesperson (SALES_EXEC or
// SALES_HEAD role) sees only the bookings of leads assigned to them; everyone
// else sees nothing. The salesperson of an invoice is the owner of its lead,
// through the quotation it was raised from: the same rule as targets and the
// 7 PM report (advances.server.ts).
// ============================================================

export type CollectionsScope = { kind: "all" } | { kind: "own"; userId: string } | { kind: "none" };

const OWN_ROLES = new Set(["SALES_EXEC", "SALES_HEAD"]);

export async function collectionsScopeFor(user: { id?: string | null; role?: string | null } | null | undefined): Promise<CollectionsScope> {
  if (!user?.id || !user.role) return { kind: "none" };
  if (hasPermission(user.role, "finance:read")) return { kind: "all" };
  const head = await loadSalesHead();
  if (head?.id === user.id) return { kind: "all" };
  if (OWN_ROLES.has(user.role) && hasPermission(user.role, "invoices:read")) return { kind: "own", userId: user.id };
  return { kind: "none" };
}

export interface CollectionsData {
  todayKey: string;
  scope: "all" | "own";
  /** Cash recorded this India month (COMPLETED payments by date paid). */
  collectedMonth: number;
  /** Cash recorded today. */
  collectedToday: number;
  summary: CollectionsSummary;
  people: (CollectionsGroupRow & { name: string })[];
  venues: (CollectionsGroupRow & { name: string })[];
  overdue: (PaymentStep & { ownerName: string | null; venueName: string | null })[];
  upcoming: (PaymentStep & { ownerName: string | null; venueName: string | null })[];
}

/** Every invoice's payment steps, with its salesperson and venue. */
export async function loadPaymentSteps(now: Date = new Date()): Promise<{ steps: PaymentStep[]; todayKey: string }> {
  const todayKey = istDayKey(now);
  const invoices = await prisma.invoice.findMany({
    where: { status: { notIn: ["DRAFT", "CANCELLED", "REFUNDED"] } },
    select: {
      id: true,
      invoiceNumber: true,
      status: true,
      totalAmount: true,
      paidAmount: true,
      createdAt: true,
      dueDate: true,
      salesQuotationId: true,
      contact: { select: { firstName: true, lastName: true } },
      booking: { select: { date: true } },
      installments: { where: { status: { not: "CANCELLED" } }, select: { id: true, label: true, amount: true, dueDate: true, order: true } },
      payments: { where: { status: "COMPLETED" }, select: { amount: true, paidAt: true, createdAt: true } },
    },
  });
  if (invoices.length === 0) return { steps: [], todayKey };
  const ids = invoices.map((i) => i.id);
  const [quotes, venueOf] = await Promise.all([
    prisma.salesQuotation.findMany({
      where: { OR: [{ invoiceId: { in: ids } }, { id: { in: invoices.flatMap((i) => i.salesQuotationId ?? []) } }] },
      orderBy: { createdAt: "desc" },
      select: { id: true, invoiceId: true, leadId: true, eventDate: true, lead: { select: { assignedToId: true } } },
    }),
    invoiceVenueIds(ids),
  ]);
  const steps = invoices.flatMap((i) => {
    const mine = quotes.filter((q) => q.invoiceId === i.id || q.id === i.salesQuotationId);
    const q = mine.find((x) => x.leadId) ?? mine[0];
    const customer = [i.contact?.firstName, i.contact?.lastName].filter(Boolean).join(" ").trim() || null;
    return paymentSteps(
      {
        id: i.id,
        number: i.invoiceNumber,
        status: i.status,
        total: Number(i.totalAmount),
        paid: Number(i.paidAmount),
        createdAt: i.createdAt,
        dueDate: i.dueDate,
        eventDate: i.booking?.date ?? q?.eventDate ?? null,
        ownerId: q?.lead?.assignedToId ?? null,
        venueId: venueOf.get(i.id) ?? null,
        customer,
        installments: i.installments.map((x) => ({ id: x.id, label: x.label, amount: Number(x.amount), dueDate: x.dueDate, order: x.order })),
        payments: i.payments.map((p) => ({ amount: Number(p.amount), at: p.paidAt ?? p.createdAt })),
      },
      todayKey,
    );
  });
  return { steps, todayKey };
}

/** The Collections panel and page. Null = this person sees nothing. */
export async function loadCollections(
  user: { id?: string | null; role?: string | null } | null | undefined,
  now: Date = new Date(),
): Promise<CollectionsData | null> {
  const scope = await collectionsScopeFor(user);
  if (scope.kind === "none") return null;
  const { steps: all, todayKey } = await loadPaymentSteps(now);
  const steps = scope.kind === "own" ? all.filter((s) => s.ownerId === scope.userId) : all;

  const month = istMonthWindow(now);
  const dayStart = new Date(Date.parse(`${todayKey}T00:00:00+05:30`));
  const ownInvoices = scope.kind === "own" ? [...new Set(steps.map((s) => s.invoiceId))] : null;
  const paid = await prisma.payment.findMany({
    where: {
      status: "COMPLETED",
      OR: [{ paidAt: { gte: month.start, lt: month.end } }, { paidAt: null, createdAt: { gte: month.start, lt: month.end } }],
      ...(ownInvoices ? { invoiceId: { in: ownInvoices } } : {}),
    },
    select: { amount: true, paidAt: true, createdAt: true },
  });
  const collectedMonth = Math.round(paid.reduce((n, p) => n + Number(p.amount), 0));
  const collectedToday = Math.round(paid.filter((p) => (p.paidAt ?? p.createdAt) >= dayStart).reduce((n, p) => n + Number(p.amount), 0));

  const ownerIds = [...new Set(steps.flatMap((s) => (s.ownerId ? [s.ownerId] : [])))];
  const venueIds = [...new Set(steps.flatMap((s) => (s.venueId ? [s.venueId] : [])))];
  const [users, venues] = await Promise.all([
    ownerIds.length ? prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true, email: true } }) : [],
    venueIds.length ? prisma.venue.findMany({ where: { id: { in: venueIds } }, select: { id: true, name: true } }) : [],
  ]);
  const userName = new Map(users.map((u) => [u.id, u.name ?? u.email ?? "Unknown"]));
  const venueName = new Map(venues.map((v) => [v.id, v.name]));
  const named = (s: PaymentStep) => ({
    ...s,
    ownerName: s.ownerId ? (userName.get(s.ownerId) ?? null) : null,
    venueName: s.venueId ? (venueName.get(s.venueId) ?? null) : null,
  });

  return {
    todayKey,
    scope: scope.kind,
    collectedMonth,
    collectedToday,
    summary: summarizeCollections(steps, todayKey),
    people: groupCollections(steps, todayKey, (s) => s.ownerId).map((r) => ({ ...r, name: r.key ? (userName.get(r.key) ?? "Unknown") : "No salesperson" })),
    venues: groupCollections(steps, todayKey, (s) => s.venueId).map((r) => ({ ...r, name: r.key ? (venueName.get(r.key) ?? "Unknown") : "No venue" })),
    overdue: overdueSteps(steps).map(named),
    upcoming: upcomingSteps(steps).map(named),
  };
}
