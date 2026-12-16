import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { auth } from "@/../auth";
import { bookingInScope, venueScopeFor } from "@/lib/crm-venue/scope";

// ============================================================
// CRM venue scope guard for every page under /bookings/[bookingId]
// (detail, edit, operations, day-of, control, execution, guests, menu,
// seating, tasting). A Customer Relationship Manager opening another venue's
// booking gets the same 404 as a missing booking. For every other role this
// is a no-op: venueScopeFor answers "unscoped" without a query and the
// children render exactly as before. Server actions still check on their own.
// ============================================================

export default async function BookingScopeLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ bookingId: string }>;
}) {
  const session = await auth();
  const scope = await venueScopeFor(session?.user);
  if (scope.scoped) {
    const { bookingId } = await params;
    if (!(await bookingInScope(scope, bookingId))) notFound();
  }
  return <>{children}</>;
}
