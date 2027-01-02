"use server";

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { formatIndiaTime } from "@/lib/india-time";
import { serialize } from "@/lib/utils";
import { hasPermission } from "@/lib/permissions";
import type { Prisma } from "@prisma/client";
import { venueScopeFor, contactInScope, invoiceScopeWhere, leadScopeWhere } from "@/lib/crm-venue/scope";
import { andScope } from "@/lib/crm-venue-leads/guards";

// ============================================================
// Types
// ============================================================

export interface TimelineItem {
  id: string;
  type:
    | "communication"
    | "booking"
    | "invoice"
    | "payment"
    | "quote"
    | "deal"
    | "whatsapp"
    | "contract"
    | "task"
    | "lead"
    | "callvibe";
  title: string;
  description: string | null;
  timestamp: string;
  metadata: Record<string, unknown>;
  entityId: string;
  entityUrl: string | null;
}

export interface Contact360TimelineResult {
  items: TimelineItem[];
  total: number;
  hasMore: boolean;
}

// ============================================================
// Contact 360° Timeline
// ============================================================

export async function getContact360Timeline(
  contactId: string,
  page = 1,
  limit = 20,
  filterTypes?: string[]
): Promise<
  | { success: true; data: Contact360TimelineResult }
  | { success: false; error: string }
> {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "contacts:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // CRM venue scope: the contact must be theirs, and the leads, bookings,
    // invoices, quotes, contracts, tasks and booking-linked messages shown are
    // only those at their venues. Every fragment below is {} for other roles.
    const scope = await venueScopeFor(session.user);
    if (!(await contactInScope(scope, contactId))) {
      return { success: false as const, error: "Contact not found" };
    }
    const bookingVenue = scope.scoped ? { venueId: { in: scope.venueIds } } : {};
    const invoiceScope = await invoiceScopeWhere(scope);
    const leadScope = scope.scoped ? { AND: [leadScopeWhere(scope)] } : {};
    const quoteScope = scope.scoped ? { lead: { is: leadScopeWhere(scope) } } : {};
    const contractScope = scope.scoped ? { booking: { is: { venueId: { in: scope.venueIds } } } } : {};
    const scopedBookingIds = scope.scoped
      ? (await prisma.booking.findMany({ where: { contactId, ...bookingVenue }, select: { id: true } })).map((b) => b.id)
      : null;
    const commScope = scopedBookingIds
      ? { OR: [{ bookingId: null }, { bookingId: { in: scopedBookingIds } }] }
      : {};

    const items: TimelineItem[] = [];

    // Build type filter set
    const types = filterTypes && filterTypes.length > 0 ? new Set(filterTypes) : null;

    // DB-level cap on high-volume sources so we don't pull thousands of rows
    // into the Node process on every page view. We still paginate the merged
    // timeline in memory, but each source contributes at most HIGH_VOLUME_TAKE
    // (most-recent) rows.
    const HIGH_VOLUME_TAKE = 200;

    // ── Run all source queries concurrently ──
    // None of these depend on each other (all keyed by contactId), so page
    // latency is max(query) instead of sum(query).
    const [
      communications,
      bookings,
      invoices,
      quotes,
      leads,
      whatsappMessages,
      contracts,
      contactBookingIds,
    ] = await Promise.all([
      // 1. Communications
      !types || types.has("communication")
        ? prisma.communication.findMany({
            where: { contactId, ...commScope },
            orderBy: { createdAt: "desc" },
            take: HIGH_VOLUME_TAKE,
            select: {
              id: true,
              type: true,
              subject: true,
              content: true,
              direction: true,
              createdAt: true,
              bookingId: true,
            },
          })
        : Promise.resolve([]),
      // 2. Bookings
      !types || types.has("booking")
        ? prisma.booking.findMany({
            where: { contactId, ...bookingVenue },
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              bookingNumber: true,
              eventName: true,
              eventType: true,
              status: true,
              date: true,
              totalAmount: true,
              createdAt: true,
              venue: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
      // 3. Invoices + Payments
      !types || types.has("invoice") || types.has("payment")
        ? prisma.invoice.findMany({
            where: andScope<Prisma.InvoiceWhereInput>({ contactId }, invoiceScope),
            orderBy: { createdAt: "desc" },
            include: {
              payments: {
                orderBy: { createdAt: "desc" },
                select: {
                  id: true,
                  amount: true,
                  status: true,
                  method: true,
                  paidAt: true,
                  createdAt: true,
                },
              },
            },
          })
        : Promise.resolve([]),
      // 4. Quotes
      !types || types.has("quote")
        ? prisma.quote.findMany({
            where: { contactId, ...quoteScope },
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              quoteNumber: true,
              title: true,
              status: true,
              totalAmount: true,
              createdAt: true,
            },
          })
        : Promise.resolve([]),
      // 5. Leads + Deals
      !types || types.has("lead") || types.has("deal")
        ? prisma.lead.findMany({
            where: { contactId, deletedAt: null, ...leadScope },
            orderBy: { createdAt: "desc" },
            include: {
              deal: {
                select: {
                  id: true,
                  title: true,
                  value: true,
                  stage: { select: { name: true } },
                  wonDate: true,
                  lostDate: true,
                  createdAt: true,
                },
              },
              assignedTo: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
      // 6. WhatsApp Messages
      !types || types.has("whatsapp")
        ? prisma.whatsAppMessage.findMany({
            where: { contactId },
            orderBy: { sentAt: "desc" },
            take: HIGH_VOLUME_TAKE,
            select: {
              id: true,
              content: true,
              direction: true,
              status: true,
              templateName: true,
              sentAt: true,
            },
          })
        : Promise.resolve([]),
      // 7. Contracts
      !types || types.has("contract")
        ? prisma.contract.findMany({
            where: { contactId, ...contractScope },
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              title: true,
              status: true,
              signedAt: true,
              sentAt: true,
              createdAt: true,
              bookingId: true,
            },
          })
        : Promise.resolve([]),
      // 8a. Booking ids for tasks
      !types || types.has("task")
        ? prisma.booking.findMany({
            where: { contactId, ...bookingVenue },
            select: { id: true },
          })
        : Promise.resolve([]),
    ]);

    // ── 1. Communications ──
    if (!types || types.has("communication")) {
      for (const c of communications) {
        items.push({
          id: c.id,
          type: "communication",
          title: c.subject || `${c.type} — ${c.direction}`,
          description: c.content.length > 200 ? c.content.slice(0, 200) + "…" : c.content,
          timestamp: c.createdAt.toISOString(),
          metadata: { commType: c.type, direction: c.direction, bookingId: c.bookingId },
          entityId: c.id,
          entityUrl: null,
        });
      }
    }

    // ── 2. Bookings ──
    if (!types || types.has("booking")) {
      for (const b of bookings) {
        items.push({
          id: b.id,
          type: "booking",
          title: `${b.eventName} (${b.bookingNumber})`,
          description: `${b.eventType} at ${b.venue.name} — ${b.status}`,
          timestamp: b.createdAt.toISOString(),
          metadata: {
            status: b.status,
            eventDate: b.date.toISOString(),
            totalAmount: Number(b.totalAmount),
            venue: b.venue.name,
          },
          entityId: b.id,
          entityUrl: `/bookings/${b.id}`,
        });
      }
    }

    // ── 3. Invoices + Payments ──
    if (!types || types.has("invoice") || types.has("payment")) {
      for (const inv of invoices) {
        if (!types || types.has("invoice")) {
          items.push({
            id: inv.id,
            type: "invoice",
            title: `Invoice ${inv.invoiceNumber}`,
            description: `${inv.status} — Total: ₹${Number(inv.totalAmount).toLocaleString("en-IN")}`,
            timestamp: inv.createdAt.toISOString(),
            metadata: {
              status: inv.status,
              totalAmount: Number(inv.totalAmount),
              balanceDue: Number(inv.balanceDue),
            },
            entityId: inv.id,
            entityUrl: `/invoices/${inv.id}`,
          });
        }
        if (!types || types.has("payment")) {
          for (const p of inv.payments) {
            items.push({
              id: p.id,
              type: "payment",
              title: `Payment — ₹${Number(p.amount).toLocaleString("en-IN")}`,
              description: `${p.method} — ${p.status}`,
              timestamp: (p.paidAt || p.createdAt).toISOString(),
              metadata: {
                status: p.status,
                method: p.method,
                amount: Number(p.amount),
                invoiceNumber: inv.invoiceNumber,
              },
              entityId: inv.id,
              entityUrl: `/invoices/${inv.id}`,
            });
          }
        }
      }
    }

    // ── 4. Quotes ──
    if (!types || types.has("quote")) {
      for (const q of quotes) {
        items.push({
          id: q.id,
          type: "quote",
          title: `Quote ${q.quoteNumber} — ${q.title}`,
          description: `${q.status} — ₹${Number(q.totalAmount).toLocaleString("en-IN")}`,
          timestamp: q.createdAt.toISOString(),
          metadata: { status: q.status, totalAmount: Number(q.totalAmount) },
          entityId: q.id,
          entityUrl: `/quotes/${q.id}`,
        });
      }
    }

    // ── 5. Leads + Deals ──
    if (!types || types.has("lead") || types.has("deal")) {
      for (const l of leads) {
        if (!types || types.has("lead")) {
          items.push({
            id: l.id,
            type: "lead",
            title: l.title,
            description: `${l.status} — Source: ${l.source.replace(/_/g, " ")}${l.assignedTo ? ` — Assigned to ${l.assignedTo.name}` : ""}`,
            timestamp: l.createdAt.toISOString(),
            metadata: {
              status: l.status,
              source: l.source,
              score: l.score,
              estimatedValue: l.estimatedValue ? Number(l.estimatedValue) : null,
            },
            entityId: l.id,
            entityUrl: `/leads/${l.id}`,
          });
        }
        if (l.deal && (!types || types.has("deal"))) {
          items.push({
            id: l.deal.id,
            type: "deal",
            title: l.deal.title,
            description: `Stage: ${l.deal.stage.name} — ₹${Number(l.deal.value).toLocaleString("en-IN")}`,
            timestamp: l.deal.createdAt.toISOString(),
            metadata: {
              stage: l.deal.stage.name,
              value: Number(l.deal.value),
              wonDate: l.deal.wonDate?.toISOString() || null,
              lostDate: l.deal.lostDate?.toISOString() || null,
            },
            entityId: l.deal.id,
            entityUrl: `/pipeline`,
          });
        }
      }
    }

    // ── 6. WhatsApp Messages ──
    if (!types || types.has("whatsapp")) {
      for (const w of whatsappMessages) {
        items.push({
          id: w.id,
          type: "whatsapp",
          title: w.templateName
            ? `WhatsApp Template: ${w.templateName}`
            : `WhatsApp Message — ${w.direction}`,
          description: w.content.length > 200 ? w.content.slice(0, 200) + "…" : w.content,
          timestamp: w.sentAt.toISOString(),
          metadata: { direction: w.direction, status: w.status, template: w.templateName },
          entityId: w.id,
          entityUrl: null,
        });
      }
    }

    // ── 7. Contracts ──
    if (!types || types.has("contract")) {
      for (const c of contracts) {
        items.push({
          id: c.id,
          type: "contract",
          title: c.title,
          description: `${c.status}${c.signedAt ? " — Signed" : c.sentAt ? " — Sent" : ""}`,
          timestamp: c.createdAt.toISOString(),
          metadata: { status: c.status, signedAt: c.signedAt?.toISOString(), bookingId: c.bookingId },
          entityId: c.id,
          entityUrl: `/contracts/${c.id}`,
        });
      }
    }

    // ── 7b. CallVibe lead pushes (one entry per push, retries folded in) ──
    if (!types || types.has("callvibe")) {
      const pushes = await prisma.callVibePushJob.findMany({
        where: { contactId },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          trigger: true,
          status: true,
          attempts: true,
          lastError: true,
          nextRunAt: true,
          createdAt: true,
          updatedAt: true,
          completedAt: true,
        },
      });
      const PUSH_TITLE: Record<string, string> = {
        SUCCESS: "Pushed to CallVibe",
        FAILED: "CallVibe push failed",
        RETRY: "CallVibe push will retry",
        RUNNING: "Sending to CallVibe",
        PENDING: "Queued for CallVibe",
      };
      const TRIGGER: Record<string, string> = {
        manual: "from the contact",
        bulk: "from the contacts list",
        auto: "automatically for a new lead",
        lead_button: "from the lead page",
      };
      for (const j of pushes) {
        const parts = [
          `Sent ${TRIGGER[j.trigger] ?? j.trigger}`,
          j.attempts > 1 ? `${j.attempts} attempts` : null,
          j.status === "RETRY" ? `next try ${formatIndiaTime(j.nextRunAt)}` : null,
          j.lastError,
        ].filter(Boolean);
        items.push({
          id: j.id,
          type: "callvibe",
          title: PUSH_TITLE[j.status] ?? `CallVibe push: ${j.status}`,
          description: parts.join(" — "),
          timestamp: (j.completedAt ?? j.updatedAt ?? j.createdAt).toISOString(),
          metadata: { status: j.status, attempts: j.attempts, trigger: j.trigger },
          entityId: j.id,
          entityUrl: null,
        });
      }
    }

    // ── 8. Tasks (via Bookings) ──
    if (!types || types.has("task")) {
      const bookingIds = contactBookingIds.map((b) => b.id);
      if (bookingIds.length > 0) {
        const tasks = await prisma.task.findMany({
          where: { bookingId: { in: bookingIds } },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            title: true,
            status: true,
            priority: true,
            dueDate: true,
            completedAt: true,
            createdAt: true,
            assignee: { select: { name: true } },
            booking: { select: { eventName: true } },
          },
        });
        for (const t of tasks) {
          items.push({
            id: t.id,
            type: "task",
            title: t.title,
            description: `${t.status} — ${t.priority} priority${t.assignee ? ` — ${t.assignee.name}` : ""}${t.booking ? ` (${t.booking.eventName})` : ""}`,
            timestamp: t.createdAt.toISOString(),
            metadata: {
              status: t.status,
              priority: t.priority,
              dueDate: t.dueDate?.toISOString() || null,
              completedAt: t.completedAt?.toISOString() || null,
            },
            entityId: t.id,
            entityUrl: `/tasks`,
          });
        }
      }
    }

    // ── Sort all items by timestamp descending ──
    items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    const total = items.length;
    const start = (page - 1) * limit;
    const paginatedItems = items.slice(start, start + limit);

    return {
      success: true as const,
      data: serialize({
        items: paginatedItems,
        total,
        hasMore: start + limit < total,
      }),
    };
  } catch (error) {
    console.error("getContact360Timeline error:", error);
    return { success: false as const, error: "Failed to load timeline" };
  }
}
