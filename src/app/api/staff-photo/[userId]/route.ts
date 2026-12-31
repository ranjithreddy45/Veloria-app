import { NextResponse } from "next/server";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { isStaffRole } from "@/lib/roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** On every response: no type guessing, and nothing from here may run as a page. */
const SAFE = { "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" };
const notFound = () => new NextResponse("Not found", { status: 404, headers: { ...SAFE, "Cache-Control": "no-store" } });

/**
 * GET /api/staff-photo/<userId>?v=<version>: a staff member's profile photo,
 * for signed-in staff only. Customers, vendors and venue owners get the same
 * answer as for a photo that isn't there. Only photos checked by saveMyPhoto
 * (JPEG, PNG or WebP bytes) are ever stored.
 */
export async function GET(req: Request, { params }: { params: Promise<{ userId: string }> }) {
  const session = await auth();
  const viewer = session?.user as { role?: string; twoFactorPending?: boolean } | undefined;
  if (!viewer || viewer.twoFactorPending || !isStaffRole(viewer.role)) return notFound();

  const { userId } = await params;
  const photo = await prisma.staffPhoto.findUnique({ where: { userId }, select: { data: true, mimeType: true, version: true } });
  if (!photo) return notFound();

  // A new photo gets a new address, so the browser may keep this one.
  const current = new URL(req.url).searchParams.get("v") === photo.version;
  return new NextResponse(new Blob([new Uint8Array(photo.data)], { type: photo.mimeType }), {
    headers: {
      ...SAFE,
      "Content-Type": photo.mimeType,
      "Content-Length": String(photo.data.byteLength),
      "Cache-Control": current ? "private, max-age=604800, immutable" : "private, no-cache",
    },
  });
}
