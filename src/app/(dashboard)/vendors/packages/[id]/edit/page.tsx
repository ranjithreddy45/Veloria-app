import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PackageIcon } from "lucide-react";

import { getPackage, listCatalogVendors } from "@/actions/vendor-catalog.actions";
import { listVendorCategories } from "@/actions/vendor-category.actions";
import { getVenues } from "@/actions/booking.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PackageBuilder } from "../../_components/package-builder";
import { getVendorAccess } from "../../../_lib/vendor-access";

export const metadata: Metadata = { title: "Edit package — Vendors & Packages" };

interface EditPackagePageProps {
  params: Promise<{ id: string }>;
}

export default async function EditPackagePage({ params }: EditPackagePageProps) {
  const { id } = await params;
  // Saving needs vendors:update; send read-only roles back to the package.
  if (!(await getVendorAccess()).canUpdate) redirect(`/vendors/packages/${id}`);

  const [pkgResult, vendorsResult, categoriesResult, venuesResult] = await Promise.all([
    getPackage(id),
    listCatalogVendors({ pageSize: 200 }),
    listVendorCategories(),
    getVenues({ activeOnly: true }),
  ]);

  if (!pkgResult.success) notFound();

  type VendorRow = { id: string; name: string; categories: string[] };
  const vendors: VendorRow[] = vendorsResult.success
    ? (vendorsResult.data.data as VendorRow[])
    : [];
  const categories = categoriesResult.success
    ? categoriesResult.data.map((c) => ({ key: c.key, label: c.label }))
    : [];
  const venues = venuesResult.success
    ? venuesResult.data.map((v: { id: string; name: string }) => ({ id: v.id, name: v.name }))
    : [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pkg = pkgResult.data as any;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={PackageIcon}
        accent="teal"
        title={`Edit: ${pkg.name}`}
        eyebrow="Vendors · Packages"
        description="Update package details, sections, items, and images."
      />

      <PackageBuilder vendors={vendors} categories={categories} venues={venues} initial={pkg} />
    </div>
  );
}
