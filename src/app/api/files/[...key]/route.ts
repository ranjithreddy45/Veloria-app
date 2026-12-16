import { NextResponse } from "next/server";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { getStorageDriver, isValidObjectKey, ObjectNotFoundError } from "@/lib/storage";
import { readS3Config } from "@/lib/storage/s3";
import { isStaffRole } from "@/lib/roles";
import { leadInScope, venueScopeFor } from "@/lib/crm-venue/scope";
import { documentInVenueScope } from "@/lib/crm-denials/entity-scope";
import { decideScopedFileAccess, type StoredFileOwner } from "@/lib/crm-denials/file-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/files/<key> — authenticated streaming proxy for object storage.
 *
 * File columns that were moved out of Postgres hold `s3://<bucket>/<key>`;
 * the display boundary turns that into this URL so the browser never sees a
 * bucket hostname or a presigned link. Per-record access is enforced where the
 * ref is handed out, not here, and keys are unguessable (cuid-style ids).
 *
 * Staff only. Every object written today comes from a staff flow (lead and BD
 * photos, BD attachments, HR claim bills, the employee handbook) and no
 * customer, vendor or venue-owner page is ever handed one of these URLs, so an
 * external login has nothing legitimate to fetch here. A future
 * customer-facing file needs its own route scoped to that customer, not a
 * wider gate on this one.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isStaffRole(session.user.role)) {
    // Same answer as a missing key: an external login learns nothing.
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { key: parts } = await params;
  const key = (parts ?? []).join("/");
  if (!isValidObjectKey(key)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const cfg = readS3Config();
  if (!cfg) {
    return NextResponse.json({ error: "Object storage is not configured." }, { status: 404 });
  }

  // The registry knows which bucket the key was written to (and its type);
  // both are optional — the configured bucket and the object's own headers
  // are enough on their own.
  let bucket = cfg.bucket;
  let registeredType: string | null = null;
  let owner: StoredFileOwner | null = null;
  try {
    const row = await prisma.storedFile.findUnique({
      where: { key },
      select: { bucket: true, contentType: true, ownerType: true, ownerId: true, createdById: true },
    });
    if (row) {
      bucket = row.bucket;
      registeredType = row.contentType;
      owner = { ownerType: row.ownerType, ownerId: row.ownerId, createdById: row.createdById };
    }
  } catch {
    // Registry unavailable — fall through to the configured bucket.
  }

  // CRM venue scope: a venue-scoped CRM may only fetch files tied to its own
  // venues (or its own uploads); keys it was never handed are refused with
  // the same answer as a missing key. Skipped entirely for every other role.
  const scope = await venueScopeFor(session.user);
  if (scope.scoped) {
    const decision = decideScopedFileAccess(key, owner, scope.userId);
    let allowed = false;
    try {
      if (decision.kind === "allow") allowed = true;
      else if (decision.kind === "lead") allowed = await leadInScope(scope, decision.leadId);
      else if (decision.kind === "document") {
        const doc = await prisma.document.findUnique({
          where: { id: decision.documentId },
          select: { isPublic: true, bookingId: true, venueId: true, contactId: true, uploadedById: true },
        });
        allowed = !!doc && (doc.isPublic || (await documentInVenueScope(scope, doc)));
      }
    } catch {
      allowed = false; // fail closed
    }
    if (!allowed) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
  }

  try {
    const obj = await getStorageDriver().getObjectStream(key, bucket);
    const type = obj.contentType || registeredType || "application/octet-stream";
    // Uploads are user-controlled bytes served from the app origin: never let a
    // markup-capable type render inline with the session cookie in scope.
    const inline = !/^(image\/svg|text\/html|application\/xhtml|text\/xml|application\/xml)/i.test(type);
    const filename = key.slice(key.lastIndexOf("/") + 1);
    const headers = new Headers({
      "Content-Type": type,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    if (obj.contentLength != null) headers.set("Content-Length", String(obj.contentLength));
    if (obj.etag) headers.set("ETag", obj.etag);
    return new NextResponse(obj.stream, { status: 200, headers });
  } catch (e) {
    if (e instanceof ObjectNotFoundError) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    console.error("[FILES_PROXY]", key, e);
    return NextResponse.json({ error: "Could not read the file." }, { status: 502 });
  }
}
