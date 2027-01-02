"use client";

import React, { useState, useTransition, useMemo } from "react";
import {
  FileTextIcon,
  PlusIcon,
  XIcon,
  TrashIcon,
  FolderOpenIcon,
  MoreHorizontalIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LockIcon,
  FileIcon,
  FileImageIcon,
  FileVideoIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import { deleteDocument } from "@/actions/document.actions";
import { DOCUMENT_CATEGORIES } from "@/schemas/document.schema";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { INDIA_TZ } from "@/lib/india-time";
import { UploadDocumentDialog } from "./upload-document-dialog";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import {
  IconTile,
  ListBody,
  ListCard,
  ListSearch,
  ListTab,
  ListTabs,
  ListToolbar,
  listToolClass,
} from "@/components/ui/list-card";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, type LookTone } from "@/lib/ui/workspace-look";

// ============================================================
// Types
// ============================================================

type Document = {
  id: string;
  name: string;
  fileName: string;
  mimeType: string;
  size: number;
  category: string;
  url: string | null;
  isPublic: boolean;
  bookingId: string | null;
  contactId: string | null;
  venueId: string | null;
  uploadedById: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

type Venue = {
  id: string;
  name: string;
  _count?: { bookings: number };
};

interface DocumentListProps {
  data: Document[];
  venues: Venue[];
  /** The page's title block. Drawn here so "Upload document" sits beside the title. */
  heading: { title: string; description: string; help?: React.ReactNode };
}

// ============================================================
// Constants
// ============================================================

const CATEGORY_LABELS: Record<string, string> = {
  CONTRACT: "Contract",
  INVOICE: "Invoice",
  PROPOSAL: "Proposal",
  PHOTO: "Photo",
  VIDEO: "Video",
  FLOOR_PLAN: "Floor Plan",
  MENU: "Menu",
  LICENSE: "License",
  INSURANCE: "Insurance",
  OTHER: "Other",
};

/** Each category keeps one of the design's pastel families. */
const CATEGORY_TONES: Record<string, LookTone> = {
  CONTRACT: "blue",
  INVOICE: "teal",
  PROPOSAL: "purple",
  PHOTO: "pink",
  VIDEO: "red",
  FLOOR_PLAN: "gold",
  MENU: "gold",
  LICENSE: "blue",
  INSURANCE: "purple",
  OTHER: "grey",
};

// ============================================================
// Helpers
// ============================================================

function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const size = bytes / Math.pow(1024, i);
  return `${size.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/** The small square at the start of a row: the icon and colour say what kind of file it is. */
function FileTile({ mimeType }: { mimeType: string }) {
  if (mimeType.startsWith("image/")) {
    return (
      <IconTile tone="pink">
        <FileImageIcon />
      </IconTile>
    );
  }
  if (mimeType.startsWith("video/")) {
    return (
      <IconTile tone="red">
        <FileVideoIcon />
      </IconTile>
    );
  }
  if (mimeType.includes("pdf")) {
    return (
      <IconTile tone="purple">
        <FileTextIcon />
      </IconTile>
    );
  }
  return (
    <IconTile tone="grey">
      <FileIcon />
    </IconTile>
  );
}

/** "Floor Plan" for FLOOR_PLAN; a category with no written label reads "Handbook" for HANDBOOK. */
function categoryLabel(category: string): string {
  if (CATEGORY_LABELS[category]) return CATEGORY_LABELS[category];
  const words = category.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function formatAdded(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: INDIA_TZ });
}

function getFileTypeLabel(mimeType: string): string {
  if (mimeType.includes("pdf")) return "PDF";
  if (mimeType.includes("word") || mimeType.includes("document")) return "DOC";
  if (mimeType.includes("sheet") || mimeType.includes("excel")) return "XLS";
  if (mimeType.startsWith("image/")) {
    const ext = mimeType.split("/")[1]?.toUpperCase();
    return ext || "IMG";
  }
  if (mimeType.startsWith("video/")) {
    const ext = mimeType.split("/")[1]?.toUpperCase();
    return ext || "VID";
  }
  return mimeType.split("/").pop()?.toUpperCase() || "FILE";
}

// ============================================================
// Document List Component
// ============================================================

export function DocumentList({ data, venues, heading }: DocumentListProps) {
  const [search, setSearch] = useRememberedState("document-list:search", "");
  const [categoryFilter, setCategoryFilter] = useRememberedState<string>("document-list:category", "all", {
    accept: (v) =>
      v === "all" || (DOCUMENT_CATEGORIES as readonly string[]).includes(v) || data.some((d) => d.category === v),
  });
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Rows that match the search box (before the category tab narrows them), so
  // each tab's count says how many rows it would show.
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data;
    return data.filter(
      (doc) =>
        doc.name.toLowerCase().includes(q) ||
        doc.fileName.toLowerCase().includes(q) ||
        doc.tags.some((t) => t.toLowerCase().includes(q)),
    );
  }, [data, search]);

  const filteredItems = useMemo(
    () => (categoryFilter === "all" ? searched : searched.filter((doc) => doc.category === categoryFilter)),
    [searched, categoryFilter],
  );

  // One tab per category that has a file: the schema's categories in their
  // own order, then any other category the files carry (HR's handbooks, for
  // one), plus the chosen one even when it is empty (so the open tab is
  // always on screen).
  const categoryTabs = useMemo(() => {
    const known = DOCUMENT_CATEGORIES as readonly string[];
    const extra = Array.from(new Set(data.map((d) => d.category)))
      .filter((c) => !known.includes(c))
      .sort((a, b) => a.localeCompare(b));
    return [...known, ...extra]
      .map((cat) => ({
        cat,
        total: data.filter((d) => d.category === cat).length,
        count: searched.filter((d) => d.category === cat).length,
      }))
      .filter((t) => t.total > 0 || t.cat === categoryFilter);
  }, [data, searched, categoryFilter]);

  const hasActiveFilters = Boolean(search) || categoryFilter !== "all";

  const clearFilters = () => {
    setSearch("");
    setCategoryFilter("all");
  };

  const handleDelete = (id: string) => {
    startTransition(async () => {
      const result = await deleteDocument(id);
      if (result.success) {
        toast.success("Document deleted");
        setDeleteId(null);
      } else {
        toast.error("Failed to delete", { description: result.error });
      }
    });
  };

  const uploadButton = (
    <button type="button" onClick={() => setAddDialogOpen(true)} className={LOOK_BUTTON_MAIN}>
      <PlusIcon className="size-4" strokeWidth={2.4} aria-hidden />
      Upload document
    </button>
  );

  return (
    <>
      <PageHeader title={heading.title} description={heading.description} help={heading.help}>
        {uploadButton}
      </PageHeader>

      <ListCard>
        {/* Categories as tabs, each with its count */}
        <ListTabs label="Documents by category">
          <ListTab active={categoryFilter === "all"} count={searched.length} onClick={() => setCategoryFilter("all")}>
            All
          </ListTab>
          {categoryTabs.map((t) => (
            <ListTab
              key={t.cat}
              active={categoryFilter === t.cat}
              count={t.count}
              onClick={() => setCategoryFilter(t.cat)}
            >
              {categoryLabel(t.cat)}
            </ListTab>
          ))}
        </ListTabs>

        <ListToolbar
          end={
            <span className="text-[12.5px] tabular-nums text-muted-foreground">
              {filteredItems.length === data.length
                ? `${data.length} ${data.length === 1 ? "document" : "documents"}`
                : `${filteredItems.length} of ${data.length} documents`}
            </span>
          }
        >
          <ListSearch
            placeholder="Search documents"
            aria-label="Search documents"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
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
        </ListToolbar>

        <ListBody>
          {filteredItems.length === 0 ? (
            hasActiveFilters ? (
              <EmptyState
                icon={<FolderOpenIcon className="size-5" />}
                title="No document matches"
                description="Try another category or a different search."
                action={
                  <button type="button" onClick={clearFilters} className={LOOK_BUTTON}>
                    Clear filters
                  </button>
                }
              />
            ) : (
              <EmptyState
                icon={<FolderOpenIcon className="size-5" />}
                title="No documents yet"
                description="Upload an agreement, an invoice or an event file and it shows here for the whole team."
                action={
                  <button type="button" onClick={() => setAddDialogOpen(true)} className={LOOK_BUTTON}>
                    <PlusIcon className="size-4" aria-hidden />
                    Upload document
                  </button>
                }
              />
            )
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Document</TableHead>
                  <TableHead className="max-md:hidden">Category</TableHead>
                  <TableHead className="max-md:hidden">Type</TableHead>
                  <TableHead className="max-md:hidden">Added</TableHead>
                  <TableHead className="max-md:hidden">Visibility</TableHead>
                  <TableHead className="w-[52px]">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredItems.map((doc) => {
                  const category = categoryLabel(doc.category);
                  const type = `${getFileTypeLabel(doc.mimeType)} · ${formatFileSize(doc.size)}`;
                  const added = formatAdded(doc.createdAt);
                  const tags = doc.tags.length > 0 ? doc.tags.slice(0, 3).join(", ") + (doc.tags.length > 3 ? ` +${doc.tags.length - 3}` : "") : null;
                  return (
                    <TableRow key={doc.id}>
                      <TableCell>
                        <RowTitle
                          lead={<FileTile mimeType={doc.mimeType} />}
                          sub={
                            <>
                              {/* On a phone the hidden columns move under the name, on two lines. */}
                              <span className="block whitespace-normal md:hidden">
                                {category} · {type}
                                <br />
                                {added} · {doc.isPublic ? "Public" : "Private"}
                                {/* Tags showed on a phone before the new look: keep them. */}
                                {tags ? ` · ${tags}` : ""}
                              </span>
                              <span className="max-md:hidden">
                                {doc.fileName}
                                {tags ? ` · ${tags}` : ""}
                              </span>
                            </>
                          }
                        >
                          {doc.url ? (
                            <a
                              href={doc.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="tap-exempt outline-none before:absolute before:inset-x-0 before:-inset-y-[11px] hover:text-primary focus-visible:underline"
                            >
                              {doc.name}
                            </a>
                          ) : (
                            doc.name
                          )}
                        </RowTitle>
                      </TableCell>
                      <TableCell className="max-md:hidden">
                        <Badge variant={CATEGORY_TONES[doc.category] ?? "grey"}>{category}</Badge>
                      </TableCell>
                      <TableCell className="max-md:hidden whitespace-nowrap tabular-nums">{type}</TableCell>
                      <TableCell className="max-md:hidden whitespace-nowrap tabular-nums">{added}</TableCell>
                      <TableCell className="max-md:hidden">
                        <Badge variant={doc.isPublic ? "teal" : "grey"}>
                          {doc.isPublic ? <GlobeIcon aria-hidden /> : <LockIcon aria-hidden />}
                          {doc.isPublic ? "Public" : "Private"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="size-10 md:size-8">
                              <MoreHorizontalIcon className="size-4" />
                              <span className="sr-only">Actions for {doc.name}</span>
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {doc.url && (
                              <DropdownMenuItem onClick={() => window.open(doc.url!, "_blank")}>
                                <ExternalLinkIcon className="mr-2 size-4" />
                                Open
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              className="text-red-600 focus:text-red-600"
                              onClick={() => setDeleteId(doc.id)}
                            >
                              <TrashIcon className="mr-2 size-4" />
                              Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </ListBody>
      </ListCard>

      {/* Upload Dialog */}
      <UploadDocumentDialog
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
            <AlertDialogTitle>Delete document</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this document? This action cannot
              be undone.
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
