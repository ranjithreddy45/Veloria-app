"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import {
  StoreIcon,
  MailIcon,
  PhoneIcon,
  MapPinIcon,
  PackageIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  VENDOR_MODULE_CATEGORY_LABELS,
  VENDOR_TYPE_LABELS,
} from "@/lib/constants";
import { archiveVendor, restoreVendor } from "@/actions/vendor-catalog.actions";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { Face } from "@/components/ui/list-card";
import { lookToneFor, type LookTone } from "@/lib/ui/workspace-look";
import { VendorFormDialog } from "./vendor-form-dialog";
import type { VendorRow, CategoryOption, VenueOption } from "./vendor-module";
import type { VendorAccess } from "../_lib/vendor-access";
import { useRememberedState } from "@/hooks/use-remembered-state";

// ============================================================
// Empanelment badge color map
// ============================================================

const EMPANELMENT_TONES: Record<string, "teal" | "gold" | "red"> = {
  empanelled: "teal",
  probation: "gold",
  suspended: "red",
};

const EMPANELMENT_LABELS: Record<string, string> = {
  empanelled: "Empanelled",
  probation: "Probation",
  suspended: "Suspended",
};

// ============================================================
// Category chip hue (for multi-category chips on the card)
// ============================================================

// The design's pastel badge families; a category added later in Settings gets
// a steady one picked from its key.
const CATEGORY_TONE: Record<string, LookTone> = {
  decor: "pink",
  catering: "gold",
  emcee: "purple",
  photography: "blue",
  av_lighting: "gold",
  entertainment: "pink",
};

// ============================================================
// VendorCard
// ============================================================

interface VendorCardProps {
  vendor: VendorRow;
  categories: CategoryOption[];
  venues: VenueOption[];
  access: VendorAccess;
}

function VendorCard({ vendor, categories, venues, access }: VendorCardProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const handleArchive = () => {
    startTransition(async () => {
      const res = await archiveVendor(vendor.id);
      if (res.success) {
        toast.success(`"${vendor.name}" archived`);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  };

  const handleRestore = () => {
    startTransition(async () => {
      const res = await restoreVendor(vendor.id);
      if (res.success) {
        toast.success(`"${vendor.name}" restored`);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  };

  const empanelStatus = vendor.empanelmentStatus ?? "empanelled";
  const catLabel = (key: string) =>
    categories.find((c) => c.key === key)?.label ??
    VENDOR_MODULE_CATEGORY_LABELS[key] ??
    key;
  const venueScopeLabel = vendor.allVenues
    ? "All venues"
    : vendor.venueIds.length > 0
      ? `${vendor.venueIds.length} venue${vendor.venueIds.length === 1 ? "" : "s"}`
      : "No venues";

  return (
    <div
      className={cn(
        "group relative flex flex-col gap-3.5 rounded-[13px] border border-border bg-card p-[17px] transition-colors duration-200 hover:border-primary/40",
        vendor.isArchived && "opacity-60"
      )}
    >
      {/* ── Header: initials, name and city, then the empanelment badge ── */}
      <div className="flex items-start gap-3">
        <Face name={vendor.name} seed={vendor.id} className="size-[44px] text-[14px]" />
        {/* The name's tap area is the whole name-and-city block (the ::before
            hangs off this block, so the link's own line clamp does not clip it). */}
        <div className="relative min-w-0 flex-1">
          <Link
            href={`/vendors/${vendor.id}`}
            className="tap-exempt line-clamp-2 break-words text-[15.5px] font-[650] leading-snug tracking-[-0.02em] text-foreground outline-none before:absolute before:inset-x-0 before:-inset-y-[6px] hover:text-primary focus-visible:underline"
          >
            {vendor.name}
          </Link>
          {vendor.city && (
            <p className="mt-0.5 flex items-center gap-1 text-[12.5px] text-muted-foreground">
              <MapPinIcon className="size-3 shrink-0" />
              {vendor.city}
            </p>
          )}
        </div>
      </div>
      {/* ── Status, then what the vendor does ── */}
      <div className="flex flex-wrap gap-1.5">
        <Badge variant={EMPANELMENT_TONES[empanelStatus] ?? "grey"} dot>
          {EMPANELMENT_LABELS[empanelStatus] ?? empanelStatus}
        </Badge>
        {vendor.categories.map((cat) => (
          <Badge key={cat} variant={CATEGORY_TONE[cat] ?? lookToneFor(cat)}>
            {catLabel(cat)}
          </Badge>
        ))}
      </div>

      {/* ── Vendor type + venue scope: one quiet line ── */}
      <p className="text-[12.5px] leading-snug text-muted-foreground">
        {VENDOR_TYPE_LABELS[vendor.vendorType ?? "EXTERNAL"] ?? "External vendor"}
        <span aria-hidden> · </span>
        {venueScopeLabel}
      </p>

      {/* ── Contact details ── */}
      <div className="flex flex-col gap-1">
        {vendor.email && (
          <a
            href={`mailto:${vendor.email}`}
            className="flex items-center gap-1.5 truncate text-detail text-muted-foreground hover:text-foreground pointer-coarse:min-h-10"
            onClick={(e) => e.stopPropagation()}
          >
            <MailIcon className="size-3 shrink-0" />
            {vendor.email}
          </a>
        )}
        {vendor.phone && (
          <p className="numeric flex items-center gap-1.5 text-detail text-muted-foreground">
            <PhoneIcon className="size-3 shrink-0" />
            {vendor.phone}
          </p>
        )}
        {!vendor.email && !vendor.phone && (
          <p className="text-detail text-muted-foreground/50">No contact info</p>
        )}
      </div>

      {/* ── Footer: package count + quality score ── */}
      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1 text-detail text-muted-foreground">
            <PackageIcon className="size-3 shrink-0" />
            <span className="numeric font-medium text-foreground">{vendor.packageCount}</span>
            {vendor.packageCount === 1 ? " package" : " packages"}
          </span>
        </div>

        {vendor.qualityScore !== null && (
          <Badge variant="teal" title="Quality score">
            QS <span className="numeric ml-1">{vendor.qualityScore}</span>
          </Badge>
        )}
      </div>

      {/* ── Actions (only the ones this user's role can actually do) ── */}
      {(access.canUpdate || access.canDelete) && (
        <div className="flex items-center gap-2">
          {access.canUpdate && (
            <VendorFormDialog
              vendor={vendor}
              categories={categories}
              venues={venues}
              trigger={
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 flex-1 text-detail pointer-coarse:h-10"
                >
                  Edit
                </Button>
              }
            />
          )}

          {!access.canDelete ? null : vendor.isArchived ? (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1 text-detail text-muted-foreground pointer-coarse:h-10"
              onClick={handleRestore}
              disabled={pending}
            >
              <ArchiveRestoreIcon className="size-3" />
              Restore
            </Button>
          ) : (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1 text-detail text-muted-foreground hover:text-destructive pointer-coarse:h-10"
                  disabled={pending}
                >
                  <ArchiveIcon className="size-3" />
                  Archive
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Archive vendor?</AlertDialogTitle>
                  <AlertDialogDescription>
                    <span className="font-medium">{vendor.name}</span> will be hidden from active
                    views. You can restore them later.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={handleArchive}>Archive</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================
// VendorsPanel
// ============================================================

interface VendorsPanelProps {
  vendors: VendorRow[];
  search: string;
  category: string;
  categories: CategoryOption[];
  venues: VenueOption[];
  access: VendorAccess;
}

export function VendorsPanel({ vendors, search, category, categories, venues, access }: VendorsPanelProps) {
  const [showArchived, setShowArchived] = useRememberedState<boolean>("vendors-panel:show-archived", false);

  // Client-side filter (no round-trip needed for the initial 100-row page)
  const filtered = React.useMemo(() => {
    let list = vendors;

    if (!showArchived) list = list.filter((v) => !v.isArchived);

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (v) =>
          v.name.toLowerCase().includes(q) ||
          (v.city ?? "").toLowerCase().includes(q) ||
          (v.email ?? "").toLowerCase().includes(q)
      );
    }

    if (category && category !== "all") {
      list = list.filter((v) => v.categories.includes(category));
    }

    return list;
  }, [vendors, search, category, showArchived]);

  const hasArchived = vendors.some((v) => v.isArchived);

  return (
    <div className="space-y-4">
      {/* Show-archived toggle */}
      {hasArchived && (
        <div className="flex items-center gap-2">
          <Switch
            id="show-archived"
            checked={showArchived}
            onCheckedChange={setShowArchived}
          />
          <Label htmlFor="show-archived" className="cursor-pointer text-body text-muted-foreground">
            Show archived vendors
          </Label>
        </div>
      )}

      {/* Grid */}
      {filtered.length === 0 ? (
        <div>
          {vendors.filter((v) => !v.isArchived).length === 0 ? (
            <EmptyState
              icon={<StoreIcon />}
              title="No vendors yet"
              description="Add your first vendor with Add vendor. Their packages can then be used in quotations across the app."
            />
          ) : (
            <EmptyState
              icon={<StoreIcon />}
              title="No vendor matches"
              description="Try a different name or city, or choose All categories to see every vendor."
            />
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((v) => (
            <VendorCard key={v.id} vendor={v} categories={categories} venues={venues} access={access} />
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================
// Loading skeleton (optional, export for Suspense)
// ============================================================

export function VendorsPanelSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="space-y-3 rounded-[13px] border border-border bg-card p-[17px]">
          <Skeleton className="h-5 w-3/4 rounded" />
          <Skeleton className="h-3.5 w-1/2 rounded" />
          <div className="flex gap-1.5">
            <Skeleton className="h-5 w-16 rounded-full" />
            <Skeleton className="h-5 w-20 rounded-full" />
          </div>
          <Skeleton className="h-3.5 w-full rounded" />
          <Skeleton className="h-8 w-full rounded-lg" />
        </div>
      ))}
    </div>
  );
}
