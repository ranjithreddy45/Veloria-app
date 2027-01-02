"use client";

import * as React from "react";
import Link from "next/link";
import { format } from "date-fns";
import { istWallClock } from "@/lib/india-time";
import {
  MailIcon,
  PhoneIcon,
  BuildingIcon,
  MapPinIcon,
  GlobeIcon,
  CalendarIcon,
  HashIcon,
  TagIcon,
  PackageIcon,
  CalendarCheckIcon,
} from "lucide-react";

import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import {
  VENDOR_STATUS_COLORS,
  VENDOR_CATEGORY_LABELS,
  VENDOR_MODULE_CATEGORY_LABELS,
  VENDOR_ASSIGNMENT_STATUS_COLORS,
  BOOKING_STATUS_COLORS,
} from "@/lib/constants";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { VendorRating } from "./vendor-rating";
import { BidList } from "./bid-list";
import { AssignVendorDialog } from "./assign-vendor-dialog";
import { ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";

// Package status colors (mirrors the package detail page)
const PACKAGE_STATUS_COLORS: Record<string, string> = {
  DRAFT: "bg-muted text-muted-foreground border-border",
  ACTIVE:
    "bg-success/12 text-success border-success/25",
  ARCHIVED:
    "bg-slate-500/12 text-slate-600 border-slate-500/20 dark:text-slate-300",
};

interface VendorPackageRow {
  id: string;
  name: string;
  category: string;
  status: string;
  price: number;
  customerPrice: number | null;
  priceUnit: string;
}

// ============================================================
// Vendor Detail Types
// ============================================================

interface BookingVendor {
  id: string;
  role: string | null;
  agreedRate: number | null;
  status: string;
  createdAt: string | Date;
  booking: {
    id: string;
    bookingNumber: string;
    eventName: string;
    date: string | Date;
    status: string;
  };
}

interface VendorBid {
  id: string;
  amount: number;
  message: string | null;
  status: string;
  submittedAt: string | Date;
  respondedAt: string | Date | null;
  booking: {
    id: string;
    bookingNumber: string;
    eventName: string;
    date: string | Date;
  };
}

interface VendorDetailData {
  id: string;
  name: string;
  category: string;
  status: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  address: string | null;
  gstin: string | null;
  website: string | null;
  rating: number;
  totalBookings: number;
  tags: string[];
  createdAt: string | Date;
  bookingVendors: BookingVendor[];
  bids: VendorBid[];
}

interface AvailableBooking {
  id: string;
  bookingNumber: string;
  eventName: string;
}

interface VendorDetailProps {
  vendor: VendorDetailData;
  availableBookings: AvailableBooking[];
  packages?: VendorPackageRow[];
  /** Show the per-package Edit link only to roles holding vendors:update. */
  canEditPackages?: boolean;
  /** Show "Add package" only to roles holding vendors:create. */
  canCreatePackages?: boolean;
}

// ============================================================
// VendorDetail Component
// ============================================================

export function VendorDetail({
  vendor,
  availableBookings,
  packages = [],
  canEditPackages = false,
  canCreatePackages = false,
}: VendorDetailProps) {
  return (
    <Tabs defaultValue="overview">
      <ListTabsList className="md:px-0">
        <ListTabsTrigger value="overview">Overview</ListTabsTrigger>
        <ListTabsTrigger value="packages" count={packages.length}>Packages</ListTabsTrigger>
        <ListTabsTrigger value="bookings" count={vendor.bookingVendors.length}>Bookings</ListTabsTrigger>
        <ListTabsTrigger value="bids" count={vendor.bids.length}>Bids</ListTabsTrigger>
      </ListTabsList>

      {/* Packages Tab */}
      <TabsContent value="packages" className="mt-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">Packages</CardTitle>
            {canCreatePackages && (
              <Button asChild size="sm">
                <Link href={`/vendors/packages/new?vendorId=${vendor.id}`}>
                  Add new package
                </Link>
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {packages.length === 0 ? (
              <EmptyState
                icon={<PackageIcon />}
                title="This partner has nothing to sell yet"
                description="Add a package so your sales team can quote this vendor without a phone call."
                action={
                  canCreatePackages ? (
                    <Button asChild size="sm">
                      <Link href={`/vendors/packages/new?vendorId=${vendor.id}`}>
                        Add the first package
                      </Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="divide-y rounded-2xl border">
                {packages.map((pkg) => (
                  <div
                    key={pkg.id}
                    className="flex flex-col gap-3 p-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <Link
                        href={`/vendors/packages/${pkg.id}`}
                        className="text-copy font-medium tracking-[-0.01em] hover:underline"
                      >
                        {pkg.name}
                      </Link>
                      <p className="text-muted-foreground mt-0.5 text-meta font-semibold">
                        {VENDOR_MODULE_CATEGORY_LABELS[pkg.category] ?? pkg.category}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="numeric text-copy font-semibold text-foreground">
                        {formatINR(pkg.customerPrice ?? pkg.price)}
                      </span>
                      <StatusBadge status={pkg.status} colorMap={PACKAGE_STATUS_COLORS} />
                      <Button variant="outline" size="sm" asChild>
                        <Link href={`/vendors/packages/${pkg.id}`}>View</Link>
                      </Button>
                      {canEditPackages && (
                        <Button variant="outline" size="sm" asChild>
                          <Link href={`/vendors/packages/${pkg.id}/edit`}>Edit</Link>
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>

      {/* Overview Tab */}
      <TabsContent value="overview" className="mt-6 space-y-6">
        <div className="grid gap-6 md:grid-cols-2">
          {/* Vendor Info Card */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Vendor information</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-3">
                <TagIcon className="text-muted-foreground size-4" />
                <div>
                  <p className="text-muted-foreground text-xs">Category</p>
                  <p className="text-sm">
                    {VENDOR_CATEGORY_LABELS[vendor.category] ?? vendor.category}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="size-4" />
                <div>
                  <p className="text-muted-foreground text-xs">Status</p>
                  <StatusBadge
                    status={vendor.status}
                    colorMap={VENDOR_STATUS_COLORS}
                  />
                </div>
              </div>
              {vendor.email && (
                <div className="flex items-center gap-3">
                  <MailIcon className="text-muted-foreground size-4" />
                  <div>
                    <p className="text-muted-foreground text-xs">Email</p>
                    <p className="text-sm">{vendor.email}</p>
                  </div>
                </div>
              )}
              {vendor.phone && (
                <div className="flex items-center gap-3">
                  <PhoneIcon className="text-muted-foreground size-4" />
                  <div>
                    <p className="text-muted-foreground text-xs">Phone</p>
                    <p className="text-sm">{vendor.phone}</p>
                  </div>
                </div>
              )}
              {vendor.company && (
                <div className="flex items-center gap-3">
                  <BuildingIcon className="text-muted-foreground size-4" />
                  <div>
                    <p className="text-muted-foreground text-xs">Company</p>
                    <p className="text-sm">{vendor.company}</p>
                  </div>
                </div>
              )}
              {vendor.address && (
                <div className="flex items-center gap-3">
                  <MapPinIcon className="text-muted-foreground size-4" />
                  <div>
                    <p className="text-muted-foreground text-xs">Address</p>
                    <p className="text-sm">{vendor.address}</p>
                  </div>
                </div>
              )}
              {vendor.website && (
                <div className="flex items-center gap-3">
                  <GlobeIcon className="text-muted-foreground size-4" />
                  <div>
                    <p className="text-muted-foreground text-xs">Website</p>
                    <a
                      href={vendor.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-primary hover:underline"
                    >
                      {vendor.website}
                    </a>
                  </div>
                </div>
              )}
              {vendor.gstin && (
                <div className="flex items-center gap-3">
                  <HashIcon className="text-muted-foreground size-4" />
                  <div>
                    <p className="text-muted-foreground text-xs">GSTIN</p>
                    <p className="numeric text-sm">{vendor.gstin}</p>
                  </div>
                </div>
              )}
              <div className="flex items-center gap-3">
                <CalendarIcon className="text-muted-foreground size-4" />
                <div>
                  <p className="text-muted-foreground text-xs">Created</p>
                  <p className="text-sm">
                    {format(istWallClock(vendor.createdAt), "dd MMM yyyy")}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Rating, Tags & Stats Card */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Rating & tags</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <p className="text-muted-foreground mb-2 text-xs">Rating</p>
                <VendorRating
                  vendorId={vendor.id}
                  currentRating={vendor.rating}
                  size="lg"
                />
              </div>
              <Separator />
              <div>
                <p className="text-muted-foreground mb-2 text-xs">
                  Total bookings
                </p>
                <p className="numeric text-2xl font-semibold tracking-[-0.02em]">
                  {vendor.totalBookings}
                </p>
              </div>
              <Separator />
              <div>
                <p className="text-muted-foreground mb-2 text-xs">Tags</p>
                {vendor.tags.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {vendor.tags.map((tag: string) => (
                      <Badge key={tag} variant="secondary">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">No tags</p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </TabsContent>

      {/* Bookings Tab */}
      <TabsContent value="bookings" className="mt-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">Assigned bookings</CardTitle>
            <AssignVendorDialog
              vendorId={vendor.id}
              vendorName={vendor.name}
              bookings={availableBookings}
            />
          </CardHeader>
          <CardContent>
            {vendor.bookingVendors.length === 0 ? (
              <EmptyState
                icon={<CalendarCheckIcon />}
                title="Not on any event yet"
                description="Assign this vendor to a booking and every event they work will be tracked here."
              />
            ) : (
              <div className="divide-y rounded-2xl border">
                {vendor.bookingVendors.map((bv) => (
                  <div
                    key={bv.id}
                    className="flex flex-col gap-3 p-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <Link
                        href={`/bookings/${bv.booking.id}`}
                        className="text-copy font-medium tracking-[-0.01em] hover:underline"
                      >
                        {bv.booking.bookingNumber} — {bv.booking.eventName}
                      </Link>
                      <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-2.5 text-xs">
                        <span className="numeric">
                          {format(
                            istWallClock(bv.booking.date),
                            "dd MMM yyyy"
                          )}
                        </span>
                        {bv.role && <span>Role: {bv.role}</span>}
                        {bv.agreedRate !== null && (
                          <span>
                            Rate{" "}
                            <span className="numeric font-medium text-foreground">
                              {formatINR(bv.agreedRate)}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge
                        status={bv.booking.status}
                        colorMap={BOOKING_STATUS_COLORS}
                      />
                      <StatusBadge
                        status={bv.status}
                        colorMap={VENDOR_ASSIGNMENT_STATUS_COLORS}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>

      {/* Bids Tab */}
      <TabsContent value="bids" className="mt-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Submitted bids</CardTitle>
          </CardHeader>
          <CardContent>
            <BidList bids={vendor.bids} showBooking />
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  );
}
