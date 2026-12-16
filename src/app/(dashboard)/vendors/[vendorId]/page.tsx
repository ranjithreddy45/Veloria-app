import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ChevronRightIcon, PencilIcon, PlusIcon, StoreIcon } from "lucide-react";

import { getVendor } from "@/actions/vendor.actions";
import { getCatalogVendor } from "@/actions/vendor-catalog.actions";
import { prisma } from "@/lib/prisma";
import { auth } from "@/../auth";
import { venueScopeFor, bookingScopeWhere } from "@/lib/crm-venue/scope";
import { serialize } from "@/lib/utils";
import { VENDOR_TYPE_LABELS } from "@/lib/constants";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/layout/page-header";
import { VendorDetail } from "../_components/vendor-detail";
import { VendorInviteButton } from "./_components/vendor-invite-button";
import { DeleteVendorButton } from "../_components/delete-vendor-button";
import { getVendorAccess } from "../_lib/vendor-access";

export const metadata: Metadata = { title: "Vendor Details" };

type CatalogVendor = {
  vendorType: string | null;
  venueIds: string[];
  allVenues: boolean;
  packages: {
    id: string;
    name: string;
    category: string;
    status: string;
    price: number;
    customerPrice: number | null;
    priceUnit: string;
  }[];
};

// ============================================================
// Vendor Detail Page
// ============================================================

interface VendorDetailPageProps {
  params: Promise<{ vendorId: string }>;
}

export default async function VendorDetailPage({
  params,
}: VendorDetailPageProps) {
  const { vendorId } = await params;
  const [result, catalogResult, access] = await Promise.all([
    getVendor(vendorId),
    getCatalogVendor(vendorId),
    getVendorAccess(),
  ]);

  if (!result.success || !result.data) {
    notFound();
  }

  const vendor = result.data;

  // Catalog-side view of the SAME vendor row (packages + vendorType + venue scope)
  const catalog = catalogResult.success
    ? (catalogResult.data as CatalogVendor)
    : null;

  // Resolve assigned venue names for display
  const venueNames =
    catalog && !catalog.allVenues && catalog.venueIds.length > 0
      ? (
          await prisma.venue.findMany({
            where: { id: { in: catalog.venueIds } },
            select: { name: true },
            orderBy: { name: "asc" },
          })
        ).map((v) => v.name)
      : [];

  const vendorTypeLabel = VENDOR_TYPE_LABELS[catalog?.vendorType ?? "EXTERNAL"] ?? "External vendor";
  const venueScopeLabel = catalog?.allVenues
    ? "All venues"
    : venueNames.length > 0
      ? `${venueNames.length} venue${venueNames.length === 1 ? "" : "s"}`
      : "No venues assigned";

  // Fetch available bookings for assignment dialog
  // CRM venue scope: only their venues' events (no filter for other roles).
  const scope = await venueScopeFor((await auth())?.user);
  const bookings = await prisma.booking.findMany({
    where: {
      status: { notIn: ["CANCELLED", "COMPLETED"] },
      ...bookingScopeWhere(scope),
    },
    select: {
      id: true,
      bookingNumber: true,
      eventName: true,
    },
    orderBy: { date: "desc" },
    take: 100,
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeader
        icon={StoreIcon}
        accent="teal"
        title={vendor.name}
        eyebrow={
          <span className="flex items-center gap-1.5">
            <Link href="/vendors" className="transition-colors hover:text-foreground">
              Vendors &amp; Packages
            </Link>
            <ChevronRightIcon className="size-3 opacity-50" />
            <span>Partner</span>
          </span>
        }
        description={vendor.company ?? undefined}
      >
        {access.canCreate && (
          <Button asChild>
            <Link href={`/vendors/packages/new?vendorId=${vendor.id}`}>
              <PlusIcon className="mr-2 size-4" />
              Add package
            </Link>
          </Button>
        )}
        {access.canUpdate && (
          <Button variant="outline" asChild>
            <Link href={`/vendors/${vendor.id}/edit`}>
              <PencilIcon className="mr-2 size-4" />
              Edit
            </Link>
          </Button>
        )}
        {/* The portal invite is gated on vendors:update server-side. */}
        {access.canUpdate && vendor.email && <VendorInviteButton vendorId={vendor.id} />}
        {access.canDelete && (
          <DeleteVendorButton vendorId={vendor.id} vendorName={vendor.name} />
        )}
      </PageHeader>

      {/* Type + venue scope */}
      <div className="-mt-2 flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="text-meta font-medium">
          {vendorTypeLabel}
        </Badge>
        <Badge variant="outline" className="text-meta" title={venueNames.join(", ")}>
          {venueScopeLabel}
        </Badge>
      </div>

      {/* Tabs */}
      <VendorDetail
        vendor={vendor}
        availableBookings={serialize(bookings)}
        packages={catalog?.packages ?? []}
        canEditPackages={access.canUpdate}
        canCreatePackages={access.canCreate}
      />
    </div>
  );
}
