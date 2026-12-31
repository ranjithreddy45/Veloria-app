"use server";

import { salesAccountabilityOn } from "@/lib/sales-ops/access.server";
import { recordDeletion } from "@/lib/sales-ops/deletions.server";
import { normalizeLeadSlot } from "@/schemas/lead.schema";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { venueScopeFor } from "@/lib/crm-venue/scope";
import { chooseLeadVenue } from "@/lib/crm-venue-leads/guards";
import { coarseContactWhere, matchesContactKey } from "@/lib/dedup";
import { revalidatePath } from "next/cache";
import { INTERNAL_ROLES } from "@/lib/roles";
import { teamForEventType } from "@/lib/crm/sales-team";
import { tryRecordLeadChanges, type LeadChange } from "@/lib/crm/lead-history";
import {
  stampsForStatus,
  validateLeadStatusChange,
} from "@/lib/marketing/lead-status-rules";
import {
  type RawLeadRow,
  mapLeadStatus,
  normalizePhone,
  splitName,
  toNumber,
  parseFlexibleDate,
} from "@/lib/sales/lead-import";

type Result<T> = { success: true; data: T } | { success: false; error: string };

export interface ImportSummary {
  imported: number;
  contactsCreated: number;
  contactsReused: number;
  replaced: number; // existing leads soft-deleted
  /// Rows whose sheet status said Qualified or Booked but which lacked the
  /// evidence those statuses now require, so they landed as Contacted.
  statusDowngraded?: number;
  /** Rows whose Owner named someone else, ignored because the importer can't assign leads. */
  ownersIgnored?: number;
  skipped: { row: number; reason: string }[];
}

// Map the sheet's "Event Details" shorthand to a friendly event type.
function mapEventType(raw?: string): string | null {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return null;
  if (s.startsWith("bday") || s.includes("birth")) return "Birthday Party";
  if (s.startsWith("corp")) return "Corporate Event";
  if (s.includes("engage")) return "Engagement";
  if (s.includes("wed")) return "Wedding";
  if (s.includes("recep")) return "Reception";
  if (s.includes("anniv")) return "Anniversary";
  if (s.includes("sangeet")) return "Sangeet";
  if (s.includes("mehandi") || s.includes("mehendi")) return "Mehandi";
  if (s.includes("haldi")) return "Haldi";
  if (s.includes("baby")) return "Baby Shower";
  if (s.includes("naming")) return "Naming Ceremony";
  if (s.includes("conference")) return "Conference";
  if (s.includes("seminar")) return "Seminar";
  return raw!.trim();
}

function buildDescription(r: RawLeadRow): string {
  const parts: string[] = [];
  if (r.diningType) parts.push(`Dining: ${r.diningType}`);
  if (r.addOns) parts.push(`Add-ons: ${r.addOns}`);
  if (r.quoteValue) parts.push(`Quote: ₹${r.quoteValue}`);
  if (r.discount) parts.push(`Discount: ${r.discount}`);
  if (r.tokenPayment) parts.push(`Token paid: ₹${r.tokenPayment}`);
  if (r.remarks) parts.push(`Remarks: ${r.remarks}`);
  return parts.join("\n");
}

/**
 * Bulk-import sales leads from parsed spreadsheet rows. Backfill semantics:
 * creates Contacts (deduped by phone) + Leads WITHOUT firing capture
 * side-effects (no auto-welcome / cadences) since this is historical data.
 * `replaceExisting` soft-deletes all current leads first (reversible via Trash).
 */
export async function importSalesLeads(
  rows: RawLeadRow[],
  opts: { replaceExisting: boolean }
): Promise<Result<ImportSummary>> {
  try {
    const session = await auth();
    if (!session?.user) return { success: false, error: "Unauthorized" };
    const role = (session.user as { role?: string }).role;
    const userId = session.user.id as string;

    if (!hasPermission(role ?? "", "leads:create")) {
      return { success: false, error: "You don't have permission to import leads." };
    }
    const canAssign = hasPermission(role ?? "", "leads:assign");
    if (opts.replaceExisting && !hasPermission(role ?? "", "leads:delete")) {
      return { success: false, error: "Replacing existing leads requires lead-delete permission." };
    }
    if (!Array.isArray(rows) || rows.length === 0) {
      return { success: false, error: "No rows to import." };
    }
    if (rows.length > 5000) {
      return { success: false, error: "Too many rows (max 5000 per import)." };
    }

    // CRM venue scope: a Customer Relationship Manager's import only matches
    // their own venues. No-op for every other role.
    const scope = await venueScopeFor(session.user);

    // Pre-load venues + active users once for name resolution.
    const [venues, users] = await Promise.all([
      prisma.venue.findMany({
        ...(scope.scoped ? { where: { id: { in: scope.venueIds } } } : {}),
        select: { id: true, name: true },
      }),
      // Staff only: an external login (customer, vendor, venue owner) must never
      // be made a lead's owner by a fuzzy name match.
      prisma.user.findMany({ where: { isActive: true, role: { in: [...INTERNAL_ROLES] } }, select: { id: true, name: true } }),
    ]);
    const resolveVenue = (hall?: string): string | null => {
      const h = (hall ?? "").trim().toLowerCase();
      if (!h) return null;
      const token = h.split(/\s+/)[0]; // "grand" from "grand hall"
      const hit =
        venues.find((v) => v.name.toLowerCase() === h) ??
        venues.find((v) => v.name.toLowerCase().includes(token));
      return hit?.id ?? null;
    };
    const resolveOwner = (owner?: string): string | null => {
      const o = (owner ?? "").trim().toLowerCase();
      if (!o) return null;
      const hit =
        users.find((u) => (u.name ?? "").toLowerCase() === o) ??
        users.find((u) => (u.name ?? "").toLowerCase().includes(o.split(/\s+/)[0]));
      const id = hit?.id ?? null;
      // Owner rule (lib/crm/owner-rule): without leads:assign an import may
      // only give leads to the importer; any other name is left to the rules.
      if (id && !canAssign && id !== userId) {
        summary.ownersIgnored = (summary.ownersIgnored ?? 0) + 1;
        return null;
      }
      return id;
    };

    // Owner + venue of an imported row. Unscoped: exactly what the sheet
    // resolved to. CRM (full lead access): the sheet's venue is kept; an
    // unmatched hall defaults to their only venue.
    const scopedImportPlacement = (
      assignedToId: string | null,
      preferredVenueId: string | null,
    ): { assignedToId: string | null; preferredVenueId: string | null } => {
      if (!scope.scoped) return { assignedToId, preferredVenueId };
      return { assignedToId, preferredVenueId: chooseLeadVenue(scope, preferredVenueId) };
    };

    const summary: ImportSummary = {
      imported: 0,
      contactsCreated: 0,
      contactsReused: 0,
      replaced: 0,
      statusDowngraded: 0,
      skipped: [],
    };

    const ownersGiven: LeadChange[] = [];
    const replacedAt = new Date();
    const recordWhy = opts.replaceExisting && (await salesAccountabilityOn());
    await prisma.$transaction(
      async (tx) => {
        if (opts.replaceExisting) {
          // Never soft-delete leads that are converted (own a Deal) or already
          // resolved (WON/LOST) — doing so orphans the linked Deal/Booking and
          // diverges pipeline KPIs. This mirrors the single-lead delete guard in
          // lead.actions.ts ("Cannot delete a lead that has been converted...").
          const del = await tx.lead.updateMany({
            where: {
              deletedAt: null,
              deal: { is: null },
              status: { notIn: ["WON", "LOST"] },
            },
            data: { deletedAt: replacedAt },
          });
          summary.replaced = del.count;
          if (recordWhy) await recordDeletion(tx, replacedAt, { reason: "OTHER", note: "Replaced by an imported file" }, { id: session.user.id as string, name: session.user.name });
        }

        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const rowNo = i + 2; // +1 header, +1 to 1-index for the user
          const name = (r.leadName ?? "").trim();
          const phone = normalizePhone(r.phone);
          if (!name && !phone) {
            summary.skipped.push({ row: rowNo, reason: "No name or phone" });
            continue;
          }

          // Resolve / create the contact — format-insensitive phone match.
          // (Audit fix) The old exact-string match compared the import's bare
          // digits against a column holding "+91…" canonical numbers, so an
          // imported customer who already enquired online got a SECOND contact.
          // Use the same coarse-filter + last-10-digit exact match the rest of
          // the app dedupes with.
          let contactId: string | null = null;
          if (phone) {
            const where = coarseContactWhere(null, phone);
            if (where) {
              const candidates = await tx.contact.findMany({
                where: { AND: [{ deletedAt: null }, where] },
                select: { id: true, email: true, phone: true },
              });
              const matched = matchesContactKey(candidates, null, phone);
              if (matched.length > 0) {
                contactId = matched[0].id;
                summary.contactsReused++;
              }
            }
          }
          if (!contactId) {
            const { firstName, lastName } = splitName(name || "Unknown");
            const contact = await tx.contact.create({
              data: {
                firstName,
                lastName,
                phone: phone ?? null,
                email: r.email?.trim() || null,
                company: r.company?.trim() || null,
                type: r.company?.trim() ? "CORPORATE" : "INDIVIDUAL",
                customerType: "New",
                enquirySource: "DIRECT", // imported sheet carries no channel
              },
              select: { id: true },
            });
            contactId = contact.id;
            summary.contactsCreated++;
          }

          const enquiry = parseFlexibleDate(r.enquiryDate);
          const eventType = mapEventType(r.eventDetails);
          const title = eventType ? `${name || "Lead"} — ${eventType}` : name || "Imported lead";

          // A spreadsheet can say "Booked" or "Positive", but Qualified and Won
          // are what Google Ads is taught from, so an imported row only keeps
          // them if it carries the evidence. Otherwise it lands as Contacted
          // and is counted, rather than importing a claim nobody checked.
          const importedEventDate = parseFlexibleDate(r.eventDate);
          const importedGuests = toNumber(r.attendees) ?? null;
          const importedValue = toNumber(r.quoteValue) ?? null;
          const mapped = mapLeadStatus(r.status) as string;
          const importFacts = {
            eventDate: importedEventDate,
            guestCount: importedGuests,
            eventType: eventType ?? null,
            bookingValue: mapped === "WON" ? importedValue : null,
          };
          const allowed = validateLeadStatusChange(mapped, importFacts).ok;
          if (!allowed) summary.statusDowngraded = (summary.statusDowngraded ?? 0) + 1;
          const status = allowed ? mapped : "CONTACTED";
          // The sheet has no closing day, and neither the enquiry day nor today is one:
          // left empty, the first payment dates the win, or a person enters the day.
          const { qualifiedAt } = stampsForStatus(status, {}, enquiry ?? new Date());

          const placement = scopedImportPlacement(resolveOwner(r.owner), resolveVenue(r.hall));
          const imported = await tx.lead.create({
            data: {
              title,
              contactId,
              createdById: userId,
              ...placement,
              ...(placement.assignedToId ? { assignedAt: new Date() } : {}),
              status: status as never,
              ...(qualifiedAt ? { qualifiedAt } : {}),
              ...(status === "WON" && importedValue ? { bookingValue: importedValue } : {}),
              source: "WALK_IN" as never,
              eventType: eventType ?? null,
              salesTeam: teamForEventType(eventType),
              eventDate: parseFlexibleDate(r.eventDate),
              guestCount: toNumber(r.attendees) ?? null,
              estimatedValue: toNumber(r.quoteValue) ?? null,
              slot: normalizeLeadSlot(r.timeSlot) || null,
              description: buildDescription(r) || null,
              ...(enquiry ? { createdAt: enquiry } : {}),
            },
          });
          summary.imported++;
          ownersGiven.push({
            leadId: imported.id,
            before: { assignedToId: null },
            after: { assignedToId: placement.assignedToId },
          });
        }
      },
      { timeout: 30000 }
    );
    // After the commit, not inside it: an error there would undo the whole import.
    await tryRecordLeadChanges(prisma, ownersGiven, {
      via: "import",
      actorId: userId,
      actorName: session.user.name,
    });

    revalidatePath("/leads");
    revalidatePath("/contacts");
    return { success: true, data: summary };
  } catch (error) {
    console.error("[IMPORT_SALES_LEADS_ERROR]", error);
    return { success: false, error: "Import failed. No changes were saved." };
  }
}
