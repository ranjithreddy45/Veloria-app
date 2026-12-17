"use server";

// ============================================================
// KRA documents in an employee's account. Rules: lib/hr/kra-documents.ts.
// HR or the manager uploads the employee's KRA sheet; the employee sees it at
// My KRA (/me/kra) and can add supporting documents. Nothing here edits or
// deletes rows outright: "Remove" only hides a document (deletedAt).
// ============================================================

import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { notifyAwait } from "@/lib/notify";
import { parseDataUrl, storeIncomingFile, toDataUrl } from "@/lib/storage/data-url";
import {
  KRA_TEAM_ROLES,
  canRemoveKraDoc,
  checkKraDocFile,
  cleanKraFileName,
  isValidKraPeriod,
  kraPeriodLabel,
  kraPeriodSortKey,
  KRA_DOC_NOTE_MAX,
  KRA_DOC_TITLE_MAX,
} from "@/lib/hr/kra-documents";
import { kraAccessFor, kraViewer } from "@/lib/hr/kra-documents.server";

type Result<T> = { success: true; data: T } | { success: false; error: string };

export interface KraDocRow {
  id: string;
  period: string;
  periodLabel: string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  note: string | null;
  uploadedByName: string | null;
  bySelf: boolean;
  createdAt: string;
  canRemove: boolean;
}

export interface KraDocEmployee {
  id: string;
  name: string;
  empCode: string | null;
  isSelf: boolean;
}

const fullName = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`.trim() || "Employee";

/** Employees whose KRA documents the viewer may open: everyone for HR; self, direct reports and (KRA managers) the sales team otherwise. */
export async function listKraDocumentEmployees(): Promise<Result<KraDocEmployee[]>> {
  const v = await kraViewer();
  if (!v) return { success: false, error: "Not signed in." };
  if (!v.isStaff) return { success: true, data: [] };
  const everyone = v.hrRead || v.hrWrite;
  const mine = v.employeeId ? [{ id: v.employeeId }, { reportingManagerId: v.employeeId }] : [];
  const team = v.perfManage ? [{ user: { role: { in: KRA_TEAM_ROLES as never[] } } }] : [];
  if (!everyone && mine.length + team.length === 0) return { success: true, data: [] };
  const rows = await prisma.employee.findMany({
    where: everyone ? { deletedAt: null } : { deletedAt: null, OR: [...mine, ...team] },
    select: { id: true, firstName: true, lastName: true, empCode: true },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    take: 2000,
  });
  const data = rows.map((e) => ({ id: e.id, name: fullName(e), empCode: e.empCode ?? null, isSelf: e.id === v.employeeId }));
  data.sort((a, b) => Number(b.isSelf) - Number(a.isSelf));
  return { success: true, data };
}

/** One employee's KRA documents, newest period first. Metadata only, never the file bytes. */
export async function listKraDocuments(
  employeeId: string
): Promise<Result<{ employeeName: string; rows: KraDocRow[]; canUpload: boolean; isSelf: boolean }>> {
  const v = await kraViewer();
  if (!v) return { success: false, error: "Not signed in." };
  const found = await kraAccessFor(v, employeeId);
  if (!found || !found.access.read) return { success: false, error: "Employee not found." };
  const docs = await prisma.hrKraDocument.findMany({
    where: { employeeId: found.employee.id, deletedAt: null },
    select: {
      id: true, period: true, title: true, fileName: true, mimeType: true, sizeBytes: true, note: true,
      uploadedById: true, uploadedByName: true, bySelf: true, createdAt: true,
    },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  const rows: KraDocRow[] = docs
    .map((d) => ({
      id: d.id,
      period: d.period,
      periodLabel: kraPeriodLabel(d.period),
      title: d.title,
      fileName: d.fileName,
      mimeType: d.mimeType,
      sizeBytes: d.sizeBytes,
      note: d.note,
      uploadedByName: d.uploadedByName,
      bySelf: d.bySelf,
      createdAt: d.createdAt.toISOString(),
      canRemove: canRemoveKraDoc(found.access, d.uploadedById, v.id),
    }))
    // Stable: newest period first, newest upload first within it.
    .sort((a, b) => kraPeriodSortKey(b.period).localeCompare(kraPeriodSortKey(a.period)));
  return {
    success: true,
    data: {
      employeeName: fullName(found.employee),
      rows,
      canUpload: found.access.upload,
      isSelf: !!v.employeeId && v.employeeId === found.employee.id,
    },
  };
}

export async function uploadKraDocument(input: {
  employeeId: string;
  period: string;
  title: string;
  fileName: string;
  dataUrl: string;
  note?: string | null;
}): Promise<Result<{ id: string }>> {
  const v = await kraViewer();
  if (!v) return { success: false, error: "Not signed in." };
  const found = await kraAccessFor(v, input?.employeeId);
  if (!found || !found.access.read) return { success: false, error: "Employee not found." };
  if (!found.access.upload) return { success: false, error: "You can't add documents to this employee's KRA." };

  if (!isValidKraPeriod(input.period)) return { success: false, error: "Pick the year or month this document is for." };
  const title = typeof input.title === "string" ? input.title.replace(/\s+/g, " ").trim() : "";
  if (title.length < 2) return { success: false, error: "Give the document a name, e.g. \"KRA sheet\"." };
  if (title.length > KRA_DOC_TITLE_MAX) return { success: false, error: `Keep the name under ${KRA_DOC_TITLE_MAX} characters.` };
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (note.length > KRA_DOC_NOTE_MAX) return { success: false, error: `Keep the note under ${KRA_DOC_NOTE_MAX} characters.` };

  const parsed = typeof input.dataUrl === "string" ? parseDataUrl(input.dataUrl) : null;
  if (!parsed) return { success: false, error: "The file couldn't be read. Please pick it again." };
  const fileName = cleanKraFileName(input.fileName);
  const check = checkKraDocFile(fileName, parsed.buffer);
  if (!check.ok) return { success: false, error: check.error };

  let stored: string;
  try {
    // Re-labelled with the type read from the bytes; the bytes pass through untouched.
    stored = await storeIncomingFile(toDataUrl(parsed.buffer, check.mimeType), {
      prefix: "hr/kra-documents",
      ownerType: "HrKraDocument",
      createdById: v.id,
    });
  } catch (e) {
    console.error("[KRA_DOC_STORE_ERROR]", e instanceof Error ? e.message : e);
    return { success: false, error: "The file couldn't be saved. Please try again." };
  }

  const bySelf = !!v.employeeId && v.employeeId === found.employee.id;
  const row = await prisma.hrKraDocument.create({
    data: {
      employeeId: found.employee.id,
      period: input.period,
      title,
      fileName,
      mimeType: check.mimeType,
      sizeBytes: parsed.buffer.length,
      data: stored,
      note: note || null,
      uploadedById: v.id,
      uploadedByName: v.name,
      bySelf,
    },
    select: { id: true },
  });

  await prisma.activityLog
    .create({
      data: {
        action: "KRA_DOCUMENT_UPLOADED",
        entityType: "HR_KRA_DOCUMENT",
        entityId: row.id,
        userId: v.id,
        changes: { employeeId: found.employee.id, period: input.period, title, fileName, sizeBytes: parsed.buffer.length },
      },
    })
    .catch((e) => console.error("[KRA_DOC_LOG_ERROR]", e instanceof Error ? e.message : e));

  // Tell the other side. Best-effort: the upload has landed either way.
  const label = kraPeriodLabel(input.period);
  try {
    if (!bySelf && found.employee.userId && found.employee.userId !== v.id) {
      await notifyAwait({
        userId: found.employee.userId,
        type: "SYSTEM",
        title: "A KRA document was added to your account",
        message: `${title} (${label}), added by ${v.name ?? "HR"}. Open My KRA to view it.`,
        actionUrl: "/me/kra",
      });
    } else if (bySelf && found.employee.reportingManagerId) {
      const mgr = await prisma.employee.findFirst({
        where: { id: found.employee.reportingManagerId, deletedAt: null },
        select: { userId: true },
      });
      if (mgr?.userId && mgr.userId !== v.id)
        await notifyAwait({
          userId: mgr.userId,
          type: "SYSTEM",
          title: `${fullName(found.employee)} added a KRA document`,
          message: `${title} (${label}).`,
          actionUrl: `/me/kra?employee=${found.employee.id}`,
        });
    }
  } catch (e) {
    console.error("[KRA_DOC_NOTIFY]", row.id, e instanceof Error ? e.message : e);
  }

  revalidatePath("/me/kra");
  revalidatePath(`/people/${found.employee.id}`);
  return { success: true, data: { id: row.id } };
}

/** Hide a document (it stays in the database). HR / KRA managers, or whoever uploaded it. */
export async function removeKraDocument(id: string): Promise<Result<{ id: string }>> {
  const v = await kraViewer();
  if (!v) return { success: false, error: "Not signed in." };
  if (typeof id !== "string" || !id) return { success: false, error: "Document not found." };
  const doc = await prisma.hrKraDocument.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, employeeId: true, uploadedById: true, title: true },
  });
  if (!doc) return { success: false, error: "This document was already removed." };
  const found = await kraAccessFor(v, doc.employeeId);
  if (!found || !found.access.read) return { success: false, error: "Document not found." };
  if (!canRemoveKraDoc(found.access, doc.uploadedById, v.id))
    return { success: false, error: "Only HR, a KRA manager or the person who uploaded it can remove it." };

  const res = await prisma.hrKraDocument.updateMany({
    where: { id, deletedAt: null },
    data: { deletedAt: new Date(), deletedById: v.id },
  });
  if (res.count !== 1) return { success: false, error: "This document was already removed." };
  await prisma.activityLog
    .create({
      data: { action: "KRA_DOCUMENT_REMOVED", entityType: "HR_KRA_DOCUMENT", entityId: id, userId: v.id, changes: { title: doc.title } },
    })
    .catch((e) => console.error("[KRA_DOC_LOG_ERROR]", e instanceof Error ? e.message : e));
  revalidatePath("/me/kra");
  revalidatePath(`/people/${doc.employeeId}`);
  return { success: true, data: { id } };
}
