"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ListIcon,
  PackageIcon,
  MoreVerticalIcon,
  PencilIcon,
  CopyIcon,
  TrashIcon,
  EyeIcon,
} from "lucide-react";

import { togglePackageStatus, duplicatePackage, deletePackage } from "@/actions/package.actions";
import { PACKAGE_TIER_COLORS } from "@/lib/constants";
import { formatINR } from "@/lib/utils";
import { StatusBadge } from "@/components/shared/status-badge";
import { Switch } from "@/components/ui/switch";
import { LOOK_CARD } from "@/lib/ui/workspace-look";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

// ============================================================
// PackageCard Props
// ============================================================

interface PackageCardProps {
  pkg: {
    id: string;
    name: string;
    description: string | null;
    eventType: string | null;
    basePrice: number;
    tier: string;
    isActive: boolean;
    imageUrl: string | null;
    _count: { items: number };
  };
}

// ============================================================
// PackageCard Component
// ============================================================

export function PackageCard({ pkg }: PackageCardProps) {
  const router = useRouter();
  const [isToggling, setIsToggling] = React.useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = React.useState(false);
  const [isDeleting, setIsDeleting] = React.useState(false);

  async function handleToggleActive() {
    setIsToggling(true);
    try {
      const result = await togglePackageStatus(pkg.id);
      if (result.success) {
        toast.success(
          result.data.isActive ? "Package activated" : "Package deactivated"
        );
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to update package status");
    } finally {
      setIsToggling(false);
    }
  }

  async function handleDuplicate() {
    try {
      const result = await duplicatePackage(pkg.id);
      if (result.success) {
        toast.success("Package duplicated successfully");
        router.push(`/packages/${result.data.id}/edit`);
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to duplicate package");
    }
  }

  async function handleDelete() {
    setIsDeleting(true);
    try {
      const result = await deletePackage(pkg.id);
      if (result.success) {
        toast.success("Package deleted successfully");
        setShowDeleteDialog(false);
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to delete package");
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <>
      {/* The design's card: picture, name and occasion, then the price row. */}
      <article className={`${LOOK_CARD} group relative flex min-w-0 flex-col overflow-hidden ${pkg.isActive ? "" : "opacity-75"}`}>
        <Link href={`/packages/${pkg.id}`} tabIndex={-1} aria-hidden className="block">
          {pkg.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={pkg.imageUrl}
              alt=""
              loading="lazy"
              className="aspect-[16/8] w-full bg-muted object-cover"
            />
          ) : (
            <div className="flex aspect-[16/5] w-full items-center justify-center bg-[#f6efe9] text-[#b79a86] dark:bg-muted dark:text-muted-foreground">
              <PackageIcon className="size-7" aria-hidden />
            </div>
          )}
        </Link>

        <div className="flex items-start justify-between gap-2 px-[17px] pt-4">
          {/* The name's tap area is the whole name-and-occasion block. */}
          <div className="relative min-w-0">
            <Link
              href={`/packages/${pkg.id}`}
              className="tap-exempt block truncate text-[15.5px] font-[650] leading-snug tracking-[-0.02em] text-foreground outline-none before:absolute before:inset-x-0 before:-inset-y-[4px] hover:text-primary focus-visible:underline"
            >
              {pkg.name}
            </Link>
            <p className="mt-0.5 truncate text-[12.5px] text-muted-foreground">
              {pkg.eventType || "Any occasion"}
            </p>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="-mr-1.5 -mt-1 size-8 shrink-0">
                <MoreVerticalIcon className="size-4" />
                <span className="sr-only">Actions</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <Link href={`/packages/${pkg.id}`}>
                  <EyeIcon className="mr-2 size-4" />
                  View details
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={`/packages/${pkg.id}/edit`}>
                  <PencilIcon className="mr-2 size-4" />
                  Edit
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleDuplicate}>
                <CopyIcon className="mr-2 size-4" />
                Duplicate
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => setShowDeleteDialog(true)}
                className="text-red-600 focus:text-red-600"
              >
                <TrashIcon className="mr-2 size-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex flex-1 flex-col gap-2.5 px-[17px] pb-3.5 pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={pkg.tier} colorMap={PACKAGE_TIER_COLORS} className="text-[11.75px] leading-[1.4]" />
            <span className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
              <ListIcon className="size-3.5 shrink-0" />
              <span className="tabular-nums">
                {pkg._count.items} {pkg._count.items === 1 ? "item" : "items"}
              </span>
            </span>
          </div>
          {pkg.description && (
            <p className="line-clamp-2 text-[13px] leading-snug text-muted-foreground">
              {pkg.description}
            </p>
          )}
        </div>

        {/* Price and the active switch */}
        <div className="mt-auto flex items-center justify-between gap-3 border-t border-[color:var(--look-rule,var(--border))] px-[17px] py-3">
          <p className="text-[14.5px] font-[680] tabular-nums text-primary">
            {formatINR(pkg.basePrice)}
            <span className="ml-1 text-[12px] font-normal text-muted-foreground">base price</span>
          </p>
          <label className="-my-2.5 flex min-h-10 cursor-pointer items-center gap-2 text-[12px] text-muted-foreground">
            {pkg.isActive ? "Active" : "Inactive"}
            <Switch
              checked={pkg.isActive}
              onCheckedChange={handleToggleActive}
              disabled={isToggling}
              size="sm"
              aria-label={`${pkg.name}: active`}
            />
          </label>
        </div>
      </article>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete package</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete &quot;{pkg.name}&quot;? This action
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              variant="destructive"
              disabled={isDeleting}
            >
              {isDeleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
