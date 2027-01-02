"use client";

import React, { useMemo, useState, useTransition } from "react";
import Image from "next/image";
import {
  ImageIcon,
  VideoIcon,
  TrashIcon,
  GlobeIcon,
  LockIcon,
  PlusIcon,
  XIcon,
  MoreVerticalIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { toast } from "sonner";
import { deleteGalleryItem, updateGalleryItem } from "@/actions/gallery.actions";
import { GalleryVisibilityToggle } from "@/components/customer-app/gallery-visibility-toggle";
import { MEDIA_TYPE_LABELS } from "@/lib/constants";
import { INDIA_TZ } from "@/lib/india-time";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { AddGalleryItemDialog } from "./add-gallery-item-dialog";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { SegmentedControl, type SegmentOption } from "@/components/ui/segmented-control";
import { ListSearch, listToolClass } from "@/components/ui/list-card";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_CARD } from "@/lib/ui/workspace-look";

// ============================================================
// Types
// ============================================================

type GalleryItem = {
  id: string;
  title: string | null;
  description: string | null;
  mediaType: string;
  url: string;
  thumbnailUrl: string | null;
  tags: string[];
  isPublic: boolean;
  order: number;
  bookingId: string | null;
  venueId: string | null;
  uploadedById: string;
  createdAt: string;
  updatedAt: string;
};

type Venue = {
  id: string;
  name: string;
  _count?: { bookings: number };
};

interface GalleryGridProps {
  data: GalleryItem[];
  venues: Venue[];
  /** Hall to show first, from ?venue=<id> — the "Add photos" link on Settings → Venues. */
  initialVenueId?: string | null;
  /** The page's title block. Drawn here so "Add item" sits beside the title. */
  heading: { title: string; description: string; help?: React.ReactNode };
}

const MEDIA_OPTIONS: SegmentOption<string>[] = [
  { value: "all", label: "All" },
  { value: "PHOTO", label: "Photos" },
  { value: "VIDEO", label: "Videos" },
];

const FILTER_TRIGGER = "w-auto min-w-32 justify-between data-[size=default]:h-10 md:data-[size=default]:h-[38px]";

function formatAdded(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: INDIA_TZ });
}

// ============================================================
// Gallery Grid Component
// ============================================================

export function GalleryGrid({ data, venues, initialVenueId = null, heading }: GalleryGridProps) {
  // A ?venue= link asks for one hall's photos: nothing remembered is put back
  // on top of it, so the link shows exactly what it names.
  const remember = !initialVenueId;
  const [search, setSearch] = useRememberedState("gallery-grid:search", "", { enabled: remember });
  const [mediaTypeFilter, setMediaTypeFilter] = useRememberedState<string>("gallery-grid:media-type", "all", {
    enabled: remember,
    accept: (v) => v === "all" || v === "PHOTO" || v === "VIDEO",
  });
  const [venueFilter, setVenueFilter] = useState<string>(
    initialVenueId && venues.some((v) => v.id === initialVenueId) ? initialVenueId : "all"
  );
  const [visibilityFilter, setVisibilityFilter] = useRememberedState<string>("gallery-grid:visibility", "all", {
    enabled: remember,
    accept: (v) => v === "all" || v === "public" || v === "private",
  });
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Filter items
  const filteredItems = useMemo(() => {
    return data.filter((item) => {
      // Search filter
      if (search) {
        const q = search.toLowerCase();
        const matchTitle = item.title?.toLowerCase().includes(q);
        const matchDesc = item.description?.toLowerCase().includes(q);
        const matchTags = item.tags.some((t) => t.toLowerCase().includes(q));
        if (!matchTitle && !matchDesc && !matchTags) return false;
      }

      // Media type filter
      if (mediaTypeFilter !== "all" && item.mediaType !== mediaTypeFilter) {
        return false;
      }

      // Venue filter
      if (venueFilter !== "all" && item.venueId !== venueFilter) {
        return false;
      }

      // Visibility filter
      if (visibilityFilter === "public" && !item.isPublic) return false;
      if (visibilityFilter === "private" && item.isPublic) return false;

      return true;
    });
  }, [data, search, mediaTypeFilter, venueFilter, visibilityFilter]);

  const hasActiveFilters =
    Boolean(search) ||
    mediaTypeFilter !== "all" ||
    venueFilter !== "all" ||
    visibilityFilter !== "all";

  const clearFilters = () => {
    setSearch("");
    setMediaTypeFilter("all");
    setVenueFilter("all");
    setVisibilityFilter("all");
  };

  const handleDelete = (id: string) => {
    startTransition(async () => {
      const result = await deleteGalleryItem(id);
      if (result.success) {
        toast.success("Gallery item deleted");
        setDeleteId(null);
      } else {
        toast.error("Failed to delete", { description: result.error });
      }
    });
  };

  const handleToggleVisibility = (item: GalleryItem) => {
    startTransition(async () => {
      const result = await updateGalleryItem(item.id, {
        isPublic: !item.isPublic,
      });
      if (result.success) {
        toast.success(
          item.isPublic
            ? "Item set to private"
            : "Item set to public"
        );
      } else {
        toast.error("Failed to update visibility", {
          description: result.error,
        });
      }
    });
  };

  const venueNames = useMemo(() => new Map(venues.map((v) => [v.id, v.name])), [venues]);

  const addButton = (
    <button type="button" onClick={() => setAddDialogOpen(true)} className={LOOK_BUTTON_MAIN}>
      <PlusIcon className="size-4" strokeWidth={2.4} aria-hidden />
      Add item
    </button>
  );

  return (
    <>
      <PageHeader title={heading.title} description={heading.description} help={heading.help}>
        {addButton}
      </PageHeader>

      {/* Photos / videos switch on the left; venue, visibility and search on the right */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          options={MEDIA_OPTIONS}
          value={mediaTypeFilter}
          onChange={setMediaTypeFilter}
          ariaLabel="Filter gallery by media type"
          size="sm"
          className="max-w-full"
        />

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:gap-[11px]">
          <span className="shrink-0 text-[12.5px] tabular-nums text-muted-foreground max-sm:order-last max-sm:w-full">
            {filteredItems.length === data.length
              ? `${data.length} ${data.length === 1 ? "item" : "items"}`
              : `${filteredItems.length} of ${data.length} items`}
          </span>

          {/* Venue Filter */}
          <Select value={venueFilter} onValueChange={setVenueFilter}>
            <SelectTrigger aria-label="Venue" className={listToolClass(venueFilter !== "all", FILTER_TRIGGER)}>
              <SelectValue placeholder="Venue" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All venues</SelectItem>
              {venues.map((venue) => (
                <SelectItem key={venue.id} value={venue.id}>
                  {venue.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Visibility Filter */}
          <Select value={visibilityFilter} onValueChange={setVisibilityFilter}>
            <SelectTrigger aria-label="Visibility" className={listToolClass(visibilityFilter !== "all", FILTER_TRIGGER)}>
              <SelectValue placeholder="Visibility" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Public and private</SelectItem>
              <SelectItem value="public">Public</SelectItem>
              <SelectItem value="private">Private</SelectItem>
            </SelectContent>
          </Select>

          {/* Clear Filters */}
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className={listToolClass(false, "border-transparent bg-transparent text-muted-foreground shadow-none")}
            >
              <XIcon className="size-3.5" />
              Clear
            </button>
          )}

          <ListSearch
            placeholder="Search gallery"
            aria-label="Search gallery"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="sm:w-[246px] md:flex-none"
          />
        </div>
      </div>

      {/* Gallery Grid */}
      {filteredItems.length === 0 ? (
        <div className={LOOK_CARD}>
          {hasActiveFilters ? (
            <EmptyState
              icon={<ImageIcon className="size-5" />}
              title="No item matches"
              description="Try another venue, a different search, or show both public and private items."
              action={
                <button type="button" onClick={clearFilters} className={LOOK_BUTTON}>
                  Clear filters
                </button>
              }
            />
          ) : (
            <EmptyState
              icon={<ImageIcon className="size-5" />}
              title="No photos or videos yet"
              description="Add the first photo or video. Pick its hall and choose whether customers see it."
              action={
                <button type="button" onClick={() => setAddDialogOpen(true)} className={LOOK_BUTTON}>
                  <PlusIcon className="size-4" aria-hidden />
                  Add item
                </button>
              }
            />
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-5">
          {filteredItems.map((item) => {
            const title = item.title || "Untitled";
            const venueName = item.venueId ? venueNames.get(item.venueId) : null;
            return (
              <article key={item.id} className={`${LOOK_CARD} group flex min-w-0 flex-col overflow-hidden`}>
                {/* Image / Video Preview */}
                <div className="relative aspect-[16/10] overflow-hidden bg-muted">
                  {item.mediaType === "VIDEO" ? (
                    <div className="flex size-full items-center justify-center bg-zinc-900/5">
                      <VideoIcon className="size-12 text-muted-foreground" />
                      {item.thumbnailUrl && (
                        <Image
                          src={item.thumbnailUrl}
                          alt={item.title || "Video thumbnail"}
                          fill
                          className="object-cover"
                          sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                        />
                      )}
                      <div className="absolute inset-0 flex items-center justify-center">
                        <div className="flex size-12 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm">
                          <VideoIcon className="size-5" />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <Image
                      src={item.thumbnailUrl || item.url}
                      alt={item.title || "Gallery photo"}
                      fill
                      className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                    />
                  )}

                  {/* Visibility Badge */}
                  <div className="absolute left-2.5 top-2.5">
                    <Badge variant={item.isPublic ? "teal" : "grey"} className="shadow-sm">
                      {item.isPublic ? <GlobeIcon aria-hidden /> : <LockIcon aria-hidden />}
                      {item.isPublic ? "Public" : "Private"}
                    </Badge>
                  </div>

                  {/* Media Type Badge */}
                  <div className="absolute right-2.5 top-2.5">
                    <Badge variant="secondary" className="border-transparent bg-black/55 text-white">
                      {MEDIA_TYPE_LABELS[item.mediaType] || item.mediaType}
                    </Badge>
                  </div>
                </div>

                {/* Name, where and when, then the row menu */}
                <div className="flex items-start justify-between gap-2 px-[17px] pt-4">
                  <div className="min-w-0">
                    <p className="truncate text-[15.5px] font-[650] leading-snug tracking-[-0.02em] text-foreground">{title}</p>
                    <p className="mt-0.5 truncate text-[12.5px] text-muted-foreground">
                      {venueName ? `${venueName} · ` : ""}
                      {formatAdded(item.createdAt)}
                    </p>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="-mr-1.5 -mt-1 size-10 shrink-0 md:size-8">
                        <MoreVerticalIcon className="size-4" />
                        <span className="sr-only">Actions for {title}</span>
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => handleToggleVisibility(item)}>
                        {item.isPublic ? (
                          <>
                            <LockIcon className="mr-2 size-4" />
                            Make private
                          </>
                        ) : (
                          <>
                            <GlobeIcon className="mr-2 size-4" />
                            Make public
                          </>
                        )}
                      </DropdownMenuItem>
                      <DropdownMenuItem className="text-red-600 focus:text-red-600" onClick={() => setDeleteId(item.id)}>
                        <TrashIcon className="mr-2 size-4" />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                <div className="flex flex-1 flex-col px-[17px] pb-4 pt-2">
                  {item.description && (
                    <p className="line-clamp-2 text-[13px] leading-snug text-muted-foreground">{item.description}</p>
                  )}
                  {item.tags.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {item.tags.slice(0, 3).map((tag) => (
                        <Badge key={tag} variant="grey">
                          {tag}
                        </Badge>
                      ))}
                      {item.tags.length > 3 && <Badge variant="grey">+{item.tags.length - 3}</Badge>}
                    </div>
                  )}
                  {/* Customer app: shown or hidden, and which hall it belongs to */}
                  <div className="mt-auto">
                    <GalleryVisibilityToggle
                      item={item}
                      venues={venues}
                      className="border-[color:var(--look-rule,var(--border))]"
                    />
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Add Dialog */}
      <AddGalleryItemDialog
        open={addDialogOpen}
        onOpenChange={setAddDialogOpen}
        venues={venues}
      />

      {/* Delete Confirmation */}
      <AlertDialog
        open={!!deleteId}
        onOpenChange={(open) => !open && setDeleteId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete gallery item</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this gallery item? This action
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteId && handleDelete(deleteId)}
              className="bg-red-600 text-white hover:bg-red-700"
              disabled={isPending}
            >
              {isPending ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
