import { prisma } from "@/lib/prisma";
import { readFileValueBytes } from "@/lib/storage/data-url";
import { KRA_DOC_INLINE_MIME } from "@/lib/hr/kra-documents";
import { kraAccessFor, kraViewer } from "@/lib/hr/kra-documents.server";

// ============================================================
// GET /api/hr/kra-documents/[id] — one KRA document file. Opens inline (PDF and
// photos) or, with ?download=1, as a download. Same access rule as the list
// (lib/hr/kra-documents.ts): HR, KRA managers, the reporting manager or the
// employee themselves, always a staff login. A real URL rather than a data-URL
// so it opens on phones and isn't eaten by a pop-up blocker.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRIVATE = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const v = await kraViewer();
  if (!v) {
    // Relative Location on purpose: behind the proxy request.url is the internal origin.
    return new Response(null, { status: 302, headers: { ...PRIVATE, Location: "/sign-in?callbackUrl=/me/kra" } });
  }
  const { id } = await params;
  const doc = await prisma.hrKraDocument.findFirst({
    where: { id, deletedAt: null },
    select: { employeeId: true, fileName: true, mimeType: true },
  });
  if (!doc) return new Response("Document not found.", { status: 404, headers: PRIVATE });
  const found = await kraAccessFor(v, doc.employeeId);
  if (!found?.access.read) return new Response("Document not found.", { status: 404, headers: PRIVATE });

  const row = await prisma.hrKraDocument.findUnique({ where: { id }, select: { data: true } });
  const bytes = row ? await readFileValueBytes(row.data).catch(() => null) : null;
  if (!bytes) return new Response("This file could not be read.", { status: 500, headers: PRIVATE });

  const inline = KRA_DOC_INLINE_MIME.has(doc.mimeType);
  const type = inline ? doc.mimeType : "application/octet-stream";
  const download = !inline || new URL(request.url).searchParams.get("download") === "1";
  const ascii = doc.fileName.replace(/[^\w.\- ()]/g, "_");
  return new Response(new Uint8Array(bytes.buffer), {
    status: 200,
    headers: {
      ...PRIVATE,
      "Content-Type": type,
      "Content-Length": String(bytes.buffer.length),
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`,
    },
  });
}
