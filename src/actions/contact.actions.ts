"use server";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { contactSchema, type ContactInput } from "@/schemas/contact.schema";
import { serialize } from "@/lib/utils";
import { logActivity } from "@/lib/activity-logger";
import { coarseContactWhere, matchesContactKey } from "@/lib/dedup";
import { isEnquirySource } from "@/lib/enquiry-source";
import {
  venueScopeFor,
  contactInScope,
  contactScopeWhere,
  invoiceScopeWhere,
  leadScopeWhere,
} from "@/lib/crm-venue/scope";
import { chooseCrmVenue, crmVenueChangeError } from "@/lib/crm-venue-leads/guards";

// ============================================================
// Enquiry status (Sales CRM) — the pipeline state of an enquiry (Contact).
// Null = new/untouched. Mirrors the lead status pill.
// ============================================================

const ENQUIRY_STATUSES = [
  "LEAD_CREATED",
  "INTERESTED",
  "NO_RESPONSE",
  "DROPPED",
] as const;

export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];

/** Server-side whitelist — enquiryStatus is a free String column, so an
 *  unvalidated value would persist straight through Prisma. */
function isEnquiryStatus(v: unknown): v is EnquiryStatus {
  return typeof v === "string" && (ENQUIRY_STATUSES as readonly string[]).includes(v);
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // India has no DST — fixed +5:30.

/** Parse a "yyyy-MM-dd" filter bound into a true **IST** day boundary instant.
 *  Server-local boundaries are wrong here: prod runs in UTC, so an enquiry
 *  created 01:00 IST (= 19:30 UTC the previous day) would fall outside its own
 *  day. Matches the IST windows the rest of the app filters on. Malformed or
 *  impossible dates (2026-02-31, 2026-13-01) return undefined → no filter,
 *  rather than a silently-wrong window from Date rollover. */
function dayBound(value: string | undefined, edge: "start" | "end"): Date | undefined {
  if (!value) return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return undefined;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const utcMidnight = Date.UTC(y, mo - 1, d);
  const chk = new Date(utcMidnight);
  // Reject rollover (Date.UTC(2026, 1, 31) silently becomes 3 Mar).
  if (chk.getUTCFullYear() !== y || chk.getUTCMonth() !== mo - 1 || chk.getUTCDate() !== d) return undefined;
  const startOfIstDay = utcMidnight - IST_OFFSET_MS; // 00:00:00.000 IST as an instant
  return edge === "start"
    ? new Date(startOfIstDay)
    : new Date(startOfIstDay + 24 * 60 * 60 * 1000 - 1); // 23:59:59.999 IST
}

// ============================================================
// Get Contacts (Paginated + Search + Enquiry filters)
// ============================================================

export async function getContacts(params?: {
  search?: string;
  page?: number;
  limit?: number;
  /** Enquiry creation date range (inclusive), "yyyy-MM-dd" or ISO. */
  createdFrom?: string;
  createdTo?: string;
  /** Enquiry status filter. "NEW" matches untouched (null) enquiries. */
  enquiryStatus?: string;
  /** Hall/Property filter. "UNASSIGNED" matches enquiries with no venue. */
  venueId?: string;
  /** Marketing-channel filter. "NONE" matches enquiries with no source yet. */
  enquirySource?: string;
  /** Only people who have raised more than one enquiry. */
  repeatOnly?: boolean;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "contacts:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const page = params?.page ?? 1;
    const limit = params?.limit ?? 50;
    const skip = (page - 1) * limit;
    const search = params?.search?.trim();

    // Exclude soft-deleted contacts; combine with any search filter.
    const where: Record<string, unknown> = { deletedAt: null };

    // Enquiry creation-date range (inclusive on both ends).
    const from = dayBound(params?.createdFrom, "start");
    const to = dayBound(params?.createdTo, "end");
    if (from || to) {
      where.createdAt = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    }

    // Enquiry status. "NEW" is the untouched (null) bucket, not a stored value.
    const status = params?.enquiryStatus?.trim();
    if (status === "NEW") {
      where.enquiryStatus = null;
    } else if (isEnquiryStatus(status)) {
      where.enquiryStatus = status;
    }

    // Hall/Property. "UNASSIGNED" is the no-venue bucket; any other non-empty
    // value filters to that venue id (a stale id simply returns no rows).
    const venueId = params?.venueId?.trim();
    if (venueId === "UNASSIGNED") {
      where.enquiryVenueId = null;
    } else if (venueId) {
      where.enquiryVenueId = venueId;
    }

    // Marketing channel. "NONE" is the not-yet-recorded bucket.
    const src = params?.enquirySource?.trim();
    if (src === "NONE") {
      where.enquirySource = null;
    } else if (isEnquirySource(src)) {
      where.enquirySource = src;
    }

    if (search) {
      where.OR = [
        { firstName: { contains: search, mode: "insensitive" as const } },
        { lastName: { contains: search, mode: "insensitive" as const } },
        { email: { contains: search, mode: "insensitive" as const } },
        { phone: { contains: search, mode: "insensitive" as const } },
        { company: { contains: search, mode: "insensitive" as const } },
      ];
    }

    // Repeat enquirers only. Prisma cannot filter on a relation COUNT directly,
    // so this asks for contacts having at least one lead and the page narrows to
    // >1 from the counts it already loaded. Honest about its limits: it is a
    // view over the loaded page, and the header still reports the true total.
    if (params?.repeatOnly) {
      where.leads = { some: { deletedAt: null } };
    }

    // CRM venue scope: only contacts tied to their venues ({} for other roles).
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) where.AND = [contactScopeWhere(scope)];

    const [contacts, total] = await Promise.all([
      prisma.contact.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: {
          enquiryVenue: { select: { id: true, name: true } },
          // How many enquiries this person has actually raised.
          //
          // "Enquiries 142, Leads 150" is not a discrepancy — a Contact is a
          // PERSON and a Lead is one event they asked about, so a repeat
          // customer legitimately has several. Until now nothing on any screen
          // showed which people those were, so the only way to see your repeat
          // business was to notice two numbers disagreeing and ask why.
          _count: { select: { leads: { where: { deletedAt: null } } } },
        },
      }),
      prisma.contact.count({ where }),
    ]);

    return {
      success: true as const,
      data: {
        data: serialize(contacts),
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error) {
    console.error("[GET_CONTACTS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch contacts" };
  }
}

// ============================================================
// Get Single Contact
// ============================================================

export async function getContact(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "contacts:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // CRM venue scope: the contact must be theirs, and the leads, bookings and
    // invoices shown are only those at their venues. Unscoped: no change.
    const scope = await venueScopeFor(session.user);
    if (!(await contactInScope(scope, id))) {
      return { success: false as const, error: "Contact not found" };
    }
    const invoiceScope = await invoiceScopeWhere(scope);

    const contact = await prisma.contact.findFirst({
      where: { id, deletedAt: null },
      include: {
        enquiryVenue: { select: { id: true, name: true } },
        leads: {
          where: scope.scoped ? { AND: [{ deletedAt: null }, leadScopeWhere(scope)] } : { deletedAt: null },
          orderBy: { createdAt: "desc" },
          include: {
            assignedTo: {
              select: { id: true, name: true, email: true },
            },
          },
        },
        bookings: {
          ...(scope.scoped ? { where: { venueId: { in: scope.venueIds } } } : {}),
          orderBy: { createdAt: "desc" },
          include: {
            venue: { select: { id: true, name: true } },
          },
        },
        invoices: {
          ...(scope.scoped ? { where: invoiceScope } : {}),
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            invoiceNumber: true,
            status: true,
            totalAmount: true,
            balanceDue: true,
            issueDate: true,
            dueDate: true,
          },
        },
      },
    });

    if (!contact) {
      return { success: false as const, error: "Contact not found" };
    }

    return { success: true as const, data: serialize(contact) };
  } catch (error) {
    console.error("[GET_CONTACT_ERROR]", error);
    return { success: false as const, error: "Failed to fetch contact" };
  }
}

// ============================================================
// Create Contact
// ============================================================

export async function createContact(data: ContactInput) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "contacts:create")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = contactSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const contactData = parsed.data;

    // CRM venue scope: a CRM's new enquiry is for one of their venues
    // (defaulted when they own exactly one), so they can see it afterwards.
    // No-op for every other role.
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) {
      const venue = chooseCrmVenue(scope, contactData.enquiryVenueId, { required: true });
      if (!venue.ok) return { success: false as const, error: venue.error };
      contactData.enquiryVenueId = venue.venueId ?? undefined;
    }

    // Check for duplicates (company-wide, never venue-scoped: a CRM must not
    // mint a second record for a customer another venue already has).
    if (contactData.email || contactData.phone) {
      const duplicateResult = await findContactDuplicates(
        contactData.email || undefined,
        contactData.phone || undefined
      );
      if (duplicateResult.success && duplicateResult.data.length > 0) {
        // (Audit fix) Name the field that ACTUALLY matched — saying "email"
        // whenever an email was supplied sent people chasing the wrong field
        // on a phone-only match.
        const dup = duplicateResult.data[0] as { email?: string | null; phone?: string | null };
        const emailMatched =
          !!contactData.email &&
          !!dup.email &&
          dup.email.trim().toLowerCase() === contactData.email.trim().toLowerCase();
        return {
          success: false as const,
          error: `A contact with this ${emailMatched ? "email" : "phone number"} already exists`,
        };
      }
    }

    const contact = await prisma.contact.create({
      data: {
        firstName: contactData.firstName,
        lastName: contactData.lastName || "",
        email: contactData.email || null,
        phone: contactData.phone || null,
        company: contactData.company || null,
        designation: contactData.designation || null,
        type: contactData.type,
        address: contactData.address || null,
        city: contactData.city || null,
        state: contactData.state || null,
        pincode: contactData.pincode || null,
        notes: contactData.notes || null,
        tags: contactData.tags,
        enquiryVenueId: contactData.enquiryVenueId || null,
        enquirySource: contactData.enquirySource || null,
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "created",
      entityType: "Contact",
      entityId: contact.id,
    });

    revalidatePath("/contacts");
    return { success: true as const, data: serialize(contact) };
  } catch (error) {
    console.error("[CREATE_CONTACT_ERROR]", error);
    return { success: false as const, error: "Failed to create contact" };
  }
}

// ============================================================
// Update Contact
// ============================================================

export async function updateContact(id: string, data: ContactInput) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "contacts:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = contactSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const existing = await prisma.contact.findUnique({ where: { id } });
    if (!existing) {
      return { success: false as const, error: "Contact not found" };
    }

    const contactData = parsed.data;

    // CRM venue scope: only their contacts, and the enquiry venue may only
    // move to one of their own venues. No-op for every other role.
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) {
      if (!(await contactInScope(scope, id))) {
        return { success: false as const, error: "Contact not found" };
      }
      const venueErr = crmVenueChangeError(scope, existing.enquiryVenueId, contactData.enquiryVenueId);
      if (venueErr) return { success: false as const, error: venueErr };
    }

    // Check duplicates excluding current contact.
    // (Audit fix) Use the SAME normalized, format-insensitive matching as the
    // create path — the old exact-string compare let "+91 98765 43210" sail
    // past an existing "9876543210" and mint exactly the duplicate the dedup
    // layer exists to prevent.
    if (contactData.email || contactData.phone) {
      const coarse = coarseContactWhere(
        contactData.email || null,
        contactData.phone || null
      );
      if (coarse) {
        const candidates = await prisma.contact.findMany({
          where: { AND: [{ deletedAt: null }, { id: { not: id } }, coarse] },
          select: { id: true, email: true, phone: true },
          take: 25,
        });
        const dups = matchesContactKey(
          candidates,
          contactData.email || null,
          contactData.phone || null
        );
        if (dups.length > 0) {
          const d = dups[0];
          const emailMatched =
            !!contactData.email &&
            !!d.email &&
            d.email.trim().toLowerCase() === contactData.email.trim().toLowerCase();
          return {
            success: false as const,
            error: `Another contact with this ${emailMatched ? "email" : "phone number"} already exists`,
          };
        }
      }
    }

    const contact = await prisma.contact.update({
      where: { id },
      data: {
        firstName: contactData.firstName,
        lastName: contactData.lastName,
        email: contactData.email || null,
        phone: contactData.phone || null,
        company: contactData.company || null,
        designation: contactData.designation || null,
        type: contactData.type,
        address: contactData.address || null,
        city: contactData.city || null,
        state: contactData.state || null,
        pincode: contactData.pincode || null,
        notes: contactData.notes || null,
        tags: contactData.tags,
        enquiryVenueId: contactData.enquiryVenueId || null,
        enquirySource: contactData.enquirySource || null,
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "updated",
      entityType: "Contact",
      entityId: contact.id,
    });

    revalidatePath("/contacts");
    revalidatePath(`/contacts/${id}`);
    return { success: true as const, data: serialize(contact) };
  } catch (error) {
    console.error("[UPDATE_CONTACT_ERROR]", error);
    return { success: false as const, error: "Failed to update contact" };
  }
}

// ============================================================
// Set Enquiry Status
// ============================================================

/** Move an enquiry (Contact) along the pipeline. Pass null to reset to "New".
 *  Stamps enquiryStatusAt so the list can show how long it's been sitting. */
export async function setEnquiryStatus(contactId: string, status: string | null) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    // Gated like every other contact write.
    if (!hasPermission(session.user.role, "contacts:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    if (!contactId || typeof contactId !== "string") {
      return { success: false as const, error: "Invalid enquiry" };
    }
    if (status !== null && !isEnquiryStatus(status)) {
      return { success: false as const, error: "Invalid enquiry status" };
    }

    const existing = await prisma.contact.findFirst({
      where: { id: contactId, deletedAt: null },
      select: { id: true, enquiryStatus: true },
    });
    // CRM venue scope: only their contacts (no-op for other roles).
    if (!existing || !(await contactInScope(await venueScopeFor(session.user), contactId))) {
      return { success: false as const, error: "Contact not found" };
    }

    // No-op guard: don't churn the timestamp when nothing changed.
    if (existing.enquiryStatus === status) {
      return { success: true as const, data: { id: contactId, enquiryStatus: status } };
    }

    const contact = await prisma.contact.update({
      where: { id: contactId },
      data: { enquiryStatus: status, enquiryStatusAt: status ? new Date() : null },
      select: { id: true, enquiryStatus: true, enquiryStatusAt: true },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "status_changed",
      entityType: "Contact",
      entityId: contactId,
      changes: { enquiryStatus: { from: existing.enquiryStatus, to: status } },
    });

    revalidatePath("/contacts");
    revalidatePath(`/contacts/${contactId}`);
    return { success: true as const, data: serialize(contact) };
  } catch (error) {
    console.error("[SET_ENQUIRY_STATUS_ERROR]", error);
    return { success: false as const, error: "Failed to update enquiry status" };
  }
}

// ============================================================
// Assign Enquiry to Hall / Property
// ============================================================

/** Assign an enquiry (Contact) to a Hall/Property. Pass null to unassign.
 *  Validates the venue exists so a stale/foreign id can't be stored. */
export async function assignEnquiryVenue(contactId: string, venueId: string | null) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    // Gated like every other contact write.
    if (!hasPermission(session.user.role, "contacts:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    if (!contactId || typeof contactId !== "string") {
      return { success: false as const, error: "Invalid enquiry" };
    }

    const existing = await prisma.contact.findFirst({
      where: { id: contactId, deletedAt: null },
      select: { id: true, enquiryVenueId: true },
    });
    if (!existing) {
      return { success: false as const, error: "Contact not found" };
    }

    // CRM venue scope: only their contacts, and only to one of their own
    // venues. No-op for every other role.
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) {
      if (!(await contactInScope(scope, contactId))) {
        return { success: false as const, error: "Contact not found" };
      }
      const venueErr = crmVenueChangeError(scope, existing.enquiryVenueId, venueId);
      if (venueErr) return { success: false as const, error: venueErr };
    }

    // Reject an unknown venue id rather than store a dangling FK.
    if (venueId) {
      const venue = await prisma.venue.findUnique({
        where: { id: venueId },
        select: { id: true },
      });
      if (!venue) {
        return { success: false as const, error: "Hall / Property not found" };
      }
    }

    // No-op guard.
    if (existing.enquiryVenueId === (venueId || null)) {
      return { success: true as const, data: { id: contactId, enquiryVenueId: venueId } };
    }

    const contact = await prisma.contact.update({
      where: { id: contactId },
      data: { enquiryVenueId: venueId || null },
      select: { id: true, enquiryVenueId: true },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "updated",
      entityType: "Contact",
      entityId: contactId,
      changes: { enquiryVenueId: { from: existing.enquiryVenueId, to: venueId || null } },
    });

    revalidatePath("/contacts");
    revalidatePath(`/contacts/${contactId}`);
    return { success: true as const, data: serialize(contact) };
  } catch (error) {
    console.error("[ASSIGN_ENQUIRY_VENUE_ERROR]", error);
    return { success: false as const, error: "Failed to assign Hall / Property" };
  }
}

// ============================================================
// Assign Lead Source (marketing channel)
// ============================================================

/**
 * Set (or clear) the channel this enquiry is credited to.
 *
 * Kept separate from updateContact so the detail page can save on change
 * without round-tripping the whole contact form — same shape as
 * assignEnquiryVenue.
 */
export async function assignEnquirySource(contactId: string, source: string | null) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    // Gated like every other contact write.
    if (!hasPermission(session.user.role, "contacts:update")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    if (!contactId || typeof contactId !== "string") {
      return { success: false as const, error: "Invalid enquiry" };
    }

    // enquirySource is a free String column, so an unvalidated value would
    // persist straight through Prisma and poison channel reporting.
    if (source !== null && !isEnquirySource(source)) {
      return { success: false as const, error: "Unknown lead source" };
    }

    const existing = await prisma.contact.findFirst({
      where: { id: contactId, deletedAt: null },
      select: { id: true, enquirySource: true },
    });
    // CRM venue scope: only their contacts (no-op for other roles).
    if (!existing || !(await contactInScope(await venueScopeFor(session.user), contactId))) {
      return { success: false as const, error: "Contact not found" };
    }

    // No-op guard.
    if (existing.enquirySource === source) {
      return { success: true as const, data: { id: contactId, enquirySource: source } };
    }

    const contact = await prisma.contact.update({
      where: { id: contactId },
      data: { enquirySource: source },
      select: { id: true, enquirySource: true },
    });

    // Attribution is a money question — log who changed it and from what.
    await logActivity({
      userId: session.user.id as string,
      action: "updated",
      entityType: "Contact",
      entityId: contactId,
      changes: { enquirySource: { from: existing.enquirySource, to: source } },
    });

    revalidatePath("/contacts");
    revalidatePath(`/contacts/${contactId}`);
    return { success: true as const, data: serialize(contact) };
  } catch (error) {
    console.error("[ASSIGN_ENQUIRY_SOURCE_ERROR]", error);
    return { success: false as const, error: "Failed to update lead source" };
  }
}

// ============================================================
// Delete Contact
// ============================================================

export async function deleteContact(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role, "contacts:delete")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const contact = await prisma.contact.findUnique({
      where: { id },
      include: {
        _count: { select: { leads: true, bookings: true, invoices: true } },
      },
    });

    if (!contact) {
      return { success: false as const, error: "Contact not found" };
    }

    // Prevent deleting contacts with related records
    if (
      contact._count.leads > 0 ||
      contact._count.bookings > 0 ||
      contact._count.invoices > 0
    ) {
      return {
        success: false as const,
        error:
          "Cannot delete contact with associated leads, bookings, or invoices. Remove those first.",
      };
    }

    // Soft-delete: set deletedAt instead of removing the row.
    await prisma.contact.update({
      where: { id },
      data: { deletedAt: new Date() },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "deleted",
      entityType: "Contact",
      entityId: id,
    });

    revalidatePath("/contacts");
    revalidatePath("/settings/trash");
    return { success: true as const, data: { id } };
  } catch (error) {
    console.error("[DELETE_CONTACT_ERROR]", error);
    return { success: false as const, error: "Failed to delete contact" };
  }
}

// ============================================================
// Restore Contact (from trash)
// ============================================================

export async function restoreContact(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    if (!hasPermission(session.user.role, "contacts:delete")) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    await prisma.contact.update({
      where: { id },
      data: { deletedAt: null },
    });
    await logActivity({
      userId: session.user.id as string,
      action: "restored",
      entityType: "Contact",
      entityId: id,
    });
    revalidatePath("/contacts");
    revalidatePath("/settings/trash");
    return { success: true as const, data: { id } };
  } catch (error) {
    console.error("[RESTORE_CONTACT_ERROR]", error);
    return { success: false as const, error: "Failed to restore contact" };
  }
}

// ============================================================
// Permanently delete contact (admin only)
// ============================================================

export async function purgeContact(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    const role = (session.user as { role?: string }).role ?? "";
    if (role !== "SUPER_ADMIN" && role !== "ADMIN") {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // FK safety: refuse purge if the contact still has related records.
    const existing = await prisma.contact.findUnique({
      where: { id },
      include: {
        _count: { select: { leads: true, bookings: true, invoices: true } },
      },
    });
    if (!existing) {
      return { success: false as const, error: "Contact not found" };
    }
    if (
      existing._count.leads > 0 ||
      existing._count.bookings > 0 ||
      existing._count.invoices > 0
    ) {
      return {
        success: false as const,
        error:
          "Cannot permanently delete a contact with associated leads, bookings, or invoices.",
      };
    }

    await prisma.contact.delete({ where: { id } });
    await logActivity({
      userId: session.user.id as string,
      action: "purged",
      entityType: "Contact",
      entityId: id,
    });
    revalidatePath("/settings/trash");
    return { success: true as const, data: { id } };
  } catch (error) {
    console.error("[PURGE_CONTACT_ERROR]", error);
    return { success: false as const, error: "Failed to purge contact" };
  }
}

// ============================================================
// Check Duplicates
// ============================================================

export async function checkDuplicates(email?: string, phone?: string) {
  try {
    // Auth gate (audit fix): this action returns names/emails/phones of
    // matching contacts. Without a session check it was a public PII oracle —
    // anyone could enumerate the customer base by probing phone numbers.
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    if (!hasPermission(session.user.role, "contacts:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // CRM venue scope: this returns names / phones of matches, so a CRM only
    // learns about contacts they can already see. No-op for other roles.
    return findContactDuplicates(email, phone, await venueScopeFor(session.user));
  } catch (error) {
    console.error("[CHECK_DUPLICATES_ERROR]", error);
    return { success: false as const, error: "Failed to check duplicates" };
  }
}

/** The duplicate lookup itself, unexported. createContact calls it unscoped. */
async function findContactDuplicates(
  email?: string,
  phone?: string,
  scope?: Awaited<ReturnType<typeof venueScopeFor>>,
) {
  try {
    // Normalised, format-insensitive match: "+91 98765 43210" == "9876543210",
    // "A@B.com" == "a@b.com". A coarse DB filter narrows the set, then
    // matchesContactKey does the exact comparison the DB cannot.
    const where = coarseContactWhere(email, phone);
    if (!where) {
      return { success: true as const, data: [] };
    }

    const candidates = await prisma.contact.findMany({
      // Ignore trashed contacts so a soft-deleted record can't block re-creation.
      where: {
        AND: [{ deletedAt: null }, where, ...(scope?.scoped ? [contactScopeWhere(scope)] : [])],
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
      },
    });

    const duplicates = matchesContactKey(candidates, email, phone);
    return { success: true as const, data: serialize(duplicates) };
  } catch (error) {
    console.error("[CHECK_DUPLICATES_ERROR]", error);
    return { success: false as const, error: "Failed to check duplicates" };
  }
}

// ============================================================
// Empty "Facebook Lead" cleanup — placeholder enquiries the FB webhook created
// when it couldn't fetch the real lead data (no Page Access Token). They carry
// the literal name "Facebook Lead" with NO phone and NO email, so there is no
// way to follow up — pure noise in the enquiry list. Matched precisely
// (name + both contacts blank) so a genuine enquiry can never be caught.
// Soft-delete (trash), recoverable for 30 days.
// ============================================================

// The exact fingerprint of a junk placeholder enquiry.
const EMPTY_FB_WHERE = {
  deletedAt: null,
  firstName: { equals: "Facebook", mode: "insensitive" as const },
  lastName: { equals: "Lead", mode: "insensitive" as const },
  phone: null,
  email: null,
  // Never touch one that somehow reached a booking — real, keep it.
  bookings: { none: {} },
} as const;

export async function getEmptyFacebookEnquiriesCount(): Promise<
  { success: true; count: number } | { success: false; error: string }
> {
  const session = await auth();
  if (!session?.user) return { success: false as const, error: "Unauthorized" };
  if (!hasPermission(session.user.role, "contacts:read")) {
    return { success: false as const, error: "Insufficient permissions" };
  }
  // CRM venue scope: only their contacts ({} for other roles).
  const scope = await venueScopeFor(session.user);
  const count = await prisma.contact.count({
    where: scope.scoped ? { AND: [EMPTY_FB_WHERE, contactScopeWhere(scope)] } : EMPTY_FB_WHERE,
  });
  return { success: true as const, count };
}

export async function deleteEmptyFacebookEnquiries(): Promise<
  { success: true; deleted: number } | { success: false; error: string }
> {
  const session = await auth();
  if (!session?.user) return { success: false as const, error: "Unauthorized" };
  if (!hasPermission(session.user.role, "contacts:delete")) {
    return { success: false as const, error: "Insufficient permissions" };
  }

  const targets = await prisma.contact.findMany({
    where: EMPTY_FB_WHERE,
    select: { id: true },
  });
  if (targets.length === 0) return { success: true as const, deleted: 0 };
  const ids = targets.map((t) => t.id);

  await prisma.$transaction([
    // Soft-delete the placeholder leads attached to these contacts (never a
    // converted one), then the contacts themselves.
    prisma.lead.updateMany({
      where: { contactId: { in: ids }, deletedAt: null, deal: { is: null } },
      data: { deletedAt: new Date() },
    }),
    prisma.contact.updateMany({
      where: { id: { in: ids } },
      data: { deletedAt: new Date(), isActive: false },
    }),
  ]);

  await logActivity({
    userId: session.user.id as string,
    action: "deleted_empty_facebook_enquiries",
    entityType: "Contact",
    entityId: "bulk",
  });
  revalidatePath("/contacts");
  revalidatePath("/leads");
  revalidatePath("/settings/trash");
  return { success: true as const, deleted: ids.length };
}
