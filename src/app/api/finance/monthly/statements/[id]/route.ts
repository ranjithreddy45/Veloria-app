import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { sessionAllows } from "@/lib/permission-claims";
import { isStaffRole } from "@/lib/roles";
import { MONEY_REFUSED, moneyRefused } from "@/lib/finance-ops/server/actor";
import { readFileValueBytes } from "@/lib/storage/data-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ============================================================
// GET /api/finance/monthly/statements/[id] — one uploaded bank statement file.
// Opens inline (PDF / image) or, with ?download=1 (and always for CSV/Excel),
// as a download. Works whether the file is a stored data-URL or an
// object-storage ref. A real URL rather than a data-URL handed to the browser,
// so it opens on phones and isn't blocked as a top-level data: navigation.
//
// AUTH: a staff login with finance:read (override-aware, like middleware).
// ============================================================

/** Only these open in the browser; everything else downloads. */
const SAFE_INLINE = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

const PRIVATE = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    // Relative Location: behind the proxy request.url is the internal origin.
    return new Response(null, { status: 302, headers: { ...PRIVATE, Location: "/sign-in?callbackUrl=/finance/monthly" } });
  }
  if (!isStaffRole(session.user.role) || !sessionAllows(session, "finance:read")) {
    return new Response("You are not allowed to view bank statements.", { status: 403, headers: PRIVATE });
  }
  // F19: with the finance_ops switch on, the MD and Finance only.
  if (await moneyRefused()) return new Response(MONEY_REFUSED, { status: 403, headers: PRIVATE });

  const { id } = await params;
  const row = await prisma.finBankStatement.findFirst({
    where: { id, deletedAt: null },
    select: { fileName: true, fileUrl: true, contentType: true },
  });
  if (!row) return new Response("Statement not found.", { status: 404, headers: PRIVATE });

  let bytes: { buffer: Buffer; contentType: string } | null = null;
  try {
    bytes = await readFileValueBytes(row.fileUrl);
  } catch (e) {
    console.error("[FINANCE_STATEMENT_READ_ERROR]", id, e instanceof Error ? e.message : e);
  }
  if (!bytes) return new Response("This statement file could not be read.", { status: 500, headers: PRIVATE });

  const stored = (row.contentType || bytes.contentType || "").toLowerCase();
  const inline = SAFE_INLINE.has(stored) && new URL(request.url).searchParams.get("download") !== "1";
  const type = SAFE_INLINE.has(stored) ? stored : stored === "text/csv" ? "text/csv; charset=utf-8" : "application/octet-stream";
  const asciiName = row.fileName.replace(/[^\w.() -]/g, "_").slice(-120) || "statement";

  return new Response(new Uint8Array(bytes.buffer), {
    status: 200,
    headers: {
      ...PRIVATE,
      "Content-Type": type,
      "Content-Length": String(bytes.buffer.length),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(row.fileName)}`,
    },
  });
}
