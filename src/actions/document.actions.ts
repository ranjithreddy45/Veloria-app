"use server";

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/utils";
import { logActivity } from "@/lib/activity-logger";
import { hasPermission } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { venueScopeFor } from "@/lib/crm-venue/scope";
import { documentInVenueScope } from "@/lib/crm-denials/entity-scope";
import { documentLinksError, documentScopeWhere } from "@/lib/crm-venue-docs/where";
import {
  documentSchema,
  documentUpdateSchema,
  type DocumentInput,
  type DocumentUpdateInput,
} from "@/schemas/document.schema";

// ============================================================
// Get Documents (Filtered)
// ============================================================

export async function getDocuments(params?: {
  category?: string;
  bookingId?: string;
  contactId?: string;
  venueId?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "documents:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const page = params?.page ?? 1;
    const limit = params?.limit ?? 50;
    const skip = (page - 1) * limit;
    const search = params?.search?.trim();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {};

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { fileName: { contains: search, mode: "insensitive" } },
        { tags: { hasSome: [search] } },
      ];
    }

    if (params?.category) {
      where.category = params.category;
    }

    if (params?.bookingId) {
      where.bookingId = params.bookingId;
    }

    if (params?.contactId) {
      where.contactId = params.contactId;
    }

    if (params?.venueId) {
      where.venueId = params.venueId;
    }

    // CRM venue scope: own uploads plus documents of in-scope bookings,
    // venues and contacts. No-op for every other role.
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) where.AND = [await documentScopeWhere(scope)];

    const [documents, total] = await Promise.all([
      prisma.document.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.document.count({ where }),
    ]);

    return {
      success: true as const,
      data: {
        data: serialize(documents),
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error) {
    console.error("[GET_DOCUMENTS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch documents" };
  }
}

// ============================================================
// Get Single Document
// ============================================================

export async function getDocument(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "documents:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const document = await prisma.document.findUnique({
      where: { id },
    });

    // CRM venue scope: an out-of-scope document reads as "not found".
    if (!document || !(await documentInVenueScope(await venueScopeFor(session.user), document))) {
      return { success: false as const, error: "Document not found" };
    }

    return { success: true as const, data: serialize(document) };
  } catch (error) {
    console.error("[GET_DOCUMENT_ERROR]", error);
    return { success: false as const, error: "Failed to fetch document" };
  }
}

// ============================================================
// Upload / Create Document
// ============================================================

export async function uploadDocument(data: DocumentInput) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "documents:create")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = documentSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: parsed.error.issues[0]?.message ?? "Validation failed",
      };
    }

    const docData = parsed.data;

    // CRM venue scope: a document may only be filed on their own bookings,
    // contacts and venues. No-op for every other role.
    const linkError = await documentLinksError(await venueScopeFor(session.user), docData);
    if (linkError) return { success: false as const, error: linkError };

    const document = await prisma.document.create({
      data: {
        name: docData.name,
        fileName: docData.fileName || docData.name,
        mimeType: docData.mimeType || "application/octet-stream",
        size: docData.size ?? 0,
        category: docData.category,
        url: docData.url || null,
        isPublic: docData.isPublic,
        bookingId: docData.bookingId || null,
        contactId: docData.contactId || null,
        venueId: docData.venueId || null,
        uploadedById: session.user.id,
        tags: docData.tags ?? [],
      },
    });

    logActivity({
      userId: session.user.id as string,
      action: "created",
      entityType: "Document",
      entityId: document.id,
    });

    revalidatePath("/documents");
    return { success: true as const, data: serialize(document) };
  } catch (error) {
    console.error("[UPLOAD_DOCUMENT_ERROR]", error);
    return { success: false as const, error: "Failed to upload document" };
  }
}

// ============================================================
// Delete Document
// ============================================================

export async function deleteDocument(id: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "documents:delete")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const existing = await prisma.document.findUnique({
      where: { id },
    });

    // CRM venue scope: an out-of-scope document reads as "not found".
    if (!existing || !(await documentInVenueScope(await venueScopeFor(session.user), existing))) {
      return { success: false as const, error: "Document not found" };
    }

    // Ownership guard: only the uploader may delete their own document; admins may delete any.
    const isPrivileged = role === "SUPER_ADMIN" || role === "ADMIN";
    if (existing.uploadedById !== session.user.id && !isPrivileged) {
      return {
        success: false as const,
        error: "You can only delete documents you uploaded",
      };
    }

    await prisma.document.delete({ where: { id } });

    logActivity({
      userId: session.user.id as string,
      action: "deleted",
      entityType: "Document",
      entityId: id,
    });

    revalidatePath("/documents");
    return { success: true as const, data: { id } };
  } catch (error) {
    console.error("[DELETE_DOCUMENT_ERROR]", error);
    return { success: false as const, error: "Failed to delete document" };
  }
}

// ============================================================
// Get Documents by Entity (for embedded use)
// ============================================================

export async function getDocumentsByEntity(
  entityType: "booking" | "contact" | "venue",
  entityId: string,
  params?: { page?: number; limit?: number }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "documents:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    if (!entityId) {
      return { success: false as const, error: "Invalid entity id" };
    }

    // Bound + sanitize pagination inputs.
    const page = Math.max(1, Math.floor(Number(params?.page) || 1));
    const limit = Math.min(
      200,
      Math.max(1, Math.floor(Number(params?.limit) || 50))
    );
    const skip = (page - 1) * limit;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {};

    switch (entityType) {
      case "booking":
        where.bookingId = entityId;
        break;
      case "contact":
        where.contactId = entityId;
        break;
      case "venue":
        where.venueId = entityId;
        break;
      default:
        return { success: false as const, error: "Invalid entity type" };
    }

    // CRM venue scope: only documents they may see on this entity. No-op for
    // every other role.
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) where.AND = [await documentScopeWhere(scope)];

    const [documents, total] = await Promise.all([
      prisma.document.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.document.count({ where }),
    ]);

    return {
      success: true as const,
      data: {
        data: serialize(documents),
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error) {
    console.error("[GET_DOCUMENTS_BY_ENTITY_ERROR]", error);
    return { success: false as const, error: "Failed to fetch documents" };
  }
}
