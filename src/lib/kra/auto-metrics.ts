// ============================================================
// KRA auto-metrics — best-effort computation of the AUTO KPIs from existing
// CRM data, per employee per "YYYY-MM". Resilient: any sub-query failure
// degrades that one metric to null (UI shows "auto-metric unavailable") rather
// than throwing. Manual KPIs are NOT computed here.
// ============================================================

import { advancesBetween, closedLeads } from "@/lib/crm/advances.server";
import { istMonthWindow } from "@/lib/crm/ist-month";
import { prisma } from "@/lib/prisma";
import type { KraRole } from "./templates";

export type AutoMetrics = Record<string, number | null>;

function monthRange(period: string): { start: Date; end: Date } {
  const [y, m] = period.split("-").map(Number);
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
}

// Bookings considered "confirmed" (signed + advance) and beyond.
const CONFIRMED_BOOKING = ["CONFIRMED", "IN_PROGRESS", "COMPLETED"] as const;

/** The value of each lead this person closed in the India month, as in the sales target. */
async function closedValues(employeeId: string, period: string): Promise<number[]> {
  const [y, m] = period.split("-").map(Number);
  const { start, end } = istMonthWindow(y, m);
  return closedLeads(await advancesBetween(start, end), start, end).flatMap((a) => (a.ownerId === employeeId ? [a.value] : []));
}

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try { return await fn(); } catch { return fallback; }
}

export async function resolveAutoMetrics(employeeId: string, role: KraRole, period: string): Promise<AutoMetrics> {
  const { start, end } = monthRange(period);
  const inMonth = { gte: start, lt: end };
  const m: AutoMetrics = {};

  if (role === "CORPORATE_SALES" || role === "INSIDE_SALES") {
    // Revenue + booking count + avg ticket from the leads this rep closed.
    const values = await safe<number[] | null>(() => closedValues(employeeId, period), null);
    // Whole rupees: adding paise can land a hair under a tier.
    const revenue = values ? Math.round(values.reduce((s, v) => s + v, 0)) : null;
    m.revenue = revenue;
    m.bookings_count = values?.length ?? null;
    m.avg_ticket = values && revenue !== null ? (values.length > 0 ? Math.round(revenue / values.length) : 0) : null;

    // Outbound calls + meetings (Communication log).
    m.outbound_calls = await safe(() => prisma.communication.count({ where: { createdById: employeeId, type: "CALL", direction: "OUTBOUND", createdAt: inMonth } }), null);
    m.meetings = await safe(() => prisma.communication.count({ where: { createdById: employeeId, type: "MEETING", createdAt: inMonth } }), null);

    // Open pipeline value (deals assigned to rep, not in a won/lost stage).
    const pipe = await safe(
      () => prisma.deal.aggregate({ where: { assignedToId: employeeId, lead: { deletedAt: null }, stage: { isWonStage: false, isLostStage: false } }, _sum: { value: true } }),
      null as null | { _sum: { value: unknown } },
    );
    m.pipeline_value = pipe?._sum.value != null ? Number(pipe._sum.value) : 0;

    // New accounts opened ≈ leads this rep created this month.
    m.new_accounts = await safe(() => prisma.lead.count({ where: { createdById: employeeId, createdAt: inMonth } }), null);

    // Proposal conversion = of the quotations sent this month, how many are booked so far.
    // A quotation also holds a booking id while the slot is only on hold, or was cancelled.
    const sent = await safe(() => prisma.salesQuotation.count({ where: { createdById: employeeId, sentAt: inMonth } }), null);
    const converted = await safe(async () => {
      const quotes = await prisma.salesQuotation.findMany({ where: { createdById: employeeId, sentAt: inMonth, bookingId: { not: null } }, select: { bookingId: true } });
      return prisma.booking.count({ where: { id: { in: quotes.flatMap((q) => q.bookingId ?? []) }, status: { in: [...CONFIRMED_BOOKING] } } });
    }, null);
    m.proposal_conversion = sent && sent > 0 ? Math.min(100, Math.round(((converted ?? 0) / sent) * 100)) : 0;

    // Six Sigma quality: of the events this rep CLOSED OUT this month, how many
    // were defect-free (final payment cleared + BEO published + on time + no
    // overdue tasks). Defect-free completions are recorded on the Velos ledger
    // by completeBooking(); total completions come from the bookings they own.
    // No completed events → neutral 100 (a rep is never penalised for a quiet
    // month here; revenue/booking KPIs already cover output).
    const completed = await safe(
      () => prisma.booking.count({ where: { createdById: employeeId, status: "COMPLETED", updatedAt: inMonth } }),
      0,
    );
    const defectFree = await safe(
      () => prisma.velosLedger.count({ where: { userId: employeeId, eventType: "quality_defect_free_event", period } }),
      0,
    );
    m.quality_events_completed = completed;
    m.quality_defect_free_events = defectFree;
    m.quality_defect_free_pct = completed > 0 ? Math.min(100, Math.round((defectFree / completed) * 100)) : 100;

    if (role === "INSIDE_SALES") {
      // First-response SLA: of leads this rep owns that arrived this month and
      // were responded to, how many beat their first-contact deadline.
      const leads = await safe(
        () => prisma.lead.findMany({
          where: { assignedToId: employeeId, createdAt: inMonth },
          select: { firstRespondedAt: true, firstContactDue: true },
        }),
        [] as { firstRespondedAt: Date | null; firstContactDue: Date | null }[],
      );
      // Only leads that had a clock: a lead made from a call a rep handled, or
      // an imported past enquiry, has no first-contact deadline to beat or miss.
      const responded = leads.filter((l) => l.firstRespondedAt && l.firstContactDue);
      const onTime = responded.filter((l) => l.firstContactDue && l.firstRespondedAt! <= l.firstContactDue);
      m.first_response_sla_pct = responded.length > 0 ? Math.round((onTime.length / responded.length) * 100) : 0;
    }
  }

  if (role === "BDM") {
    // Signings = deals this BDM moved to WON this month.
    m.bdm_signings = await safe(() => prisma.acqDeal.count({ where: { bdExecutiveId: employeeId, stage: "WON", wonAt: inMonth, deletedAt: null } }), null);
    // Owner outreach calls + site visits from the acq activity log.
    m.bdm_owner_calls = await safe(() => prisma.acqLeadActivity.count({ where: { actorId: employeeId, channel: "CALL", createdAt: inMonth } }), null);
    m.bdm_site_visits = await safe(() => prisma.acqLeadActivity.count({ where: { actorId: employeeId, channel: "VISIT", createdAt: inMonth } }), null);
    // Qualified pipeline carried into next month (mid-funnel stages, open now).
    m.bdm_qualified_pipeline = await safe(
      () => prisma.acqDeal.count({ where: { bdExecutiveId: employeeId, stage: { in: ["EVALUATION", "EVALUATION_COMPLETED", "PROPOSAL_SENT", "NEGOTIATION", "CONTRACT_SENT"] as unknown as never }, deletedAt: null } }),
      null,
    );
  }

  return m;
}
