"use client";

import * as React from "react";
import { type ColumnDef } from "@tanstack/react-table";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  LayoutGridIcon,
  ListIcon,
  MoreHorizontalIcon,
  PencilIcon,
  TrashIcon,
  UtensilsIcon,
} from "lucide-react";
import { toast } from "sonner";

import { DataTable, DataTableColumnHeader } from "@/components/shared/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { deleteMenuItem } from "@/actions/menu.actions";
import { formatINR } from "@/lib/utils";
import { MENU_CATEGORIES } from "@/lib/constants";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { EmptyState } from "@/components/ui/empty-state";
import { ListSearch } from "@/components/ui/list-card";
import { SegmentedControl, type SegmentOption } from "@/components/ui/segmented-control";
import { ViewTabs } from "@/components/ui/view-tabs";
import { LOOK_BUTTON, LOOK_CARD } from "@/lib/ui/workspace-look";

// ============================================================
// MenuItem Type (matching serialized Prisma MenuItem)
// ============================================================

interface MenuItem {
  id: string;
  name: string;
  description: string | null;
  category: string;
  cuisine: string | null;
  dietaryTags: string[];
  pricePerHead: number;
  imageUrl: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

// ============================================================
// Actions Cell
// ============================================================

function ActionsCell({ item }: { item: MenuItem }) {
  const router = useRouter();

  const handleDelete = async () => {
    const result = await deleteMenuItem(item.id);
    if (result.success) {
      toast.success("Menu item deleted successfully");
      router.refresh();
    } else {
      toast.error(result.error);
    }
  };

  return (
    <AlertDialog>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-10 shrink-0 md:size-8">
            <MoreHorizontalIcon className="size-4" />
            <span className="sr-only">Actions for {item.name}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={`/menu/${item.id}/edit`}>
              <PencilIcon className="mr-2 size-4" />
              Edit
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <AlertDialogTrigger asChild>
            <DropdownMenuItem className="text-destructive">
              <TrashIcon className="mr-2 size-4" />
              Delete
            </DropdownMenuItem>
          </AlertDialogTrigger>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete menu item</AlertDialogTitle>
          <AlertDialogDescription>
            Are you sure you want to delete{" "}
            <span className="font-medium">{item.name}</span>? This action
            cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={handleDelete}
            className="bg-destructive text-white hover:bg-destructive/90"
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Vegetarian-style tags read green, non-vegetarian red, the rest quiet. */
function dietTone(tag: string): "teal" | "red" | "grey" {
  const t = tag.toLowerCase();
  if (t.includes("non")) return "red";
  if (t.includes("veg") || t.includes("jain")) return "teal";
  return "grey";
}

// ============================================================
// Columns Definition
// ============================================================

const columns: ColumnDef<MenuItem>[] = [
  {
    accessorKey: "name",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Name" />
    ),
    cell: ({ row }) => {
      const item = row.original;
      return (
        <div className="min-w-0 max-w-[340px]">
          <Link
            href={`/menu/${item.id}/edit`}
            className="block truncate text-[13.7px] font-[620] tracking-[-0.012em] text-foreground outline-none hover:text-primary focus-visible:underline"
          >
            {item.name}
          </Link>
          {item.description && (
            <p className="mt-[3px] line-clamp-1 text-[12px] text-muted-foreground">
              {item.description}
            </p>
          )}
        </div>
      );
    },
  },
  {
    accessorKey: "category",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Category" />
    ),
    cell: ({ row }) => (
      <Badge variant="grey">{row.getValue("category")}</Badge>
    ),
  },
  {
    accessorKey: "cuisine",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Cuisine" />
    ),
    cell: ({ row }) => (
      <span>{row.getValue("cuisine") || "--"}</span>
    ),
  },
  {
    accessorKey: "pricePerHead",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Price/Head" />
    ),
    cell: ({ row }) => (
      <b className="tabular-nums">{formatINR(row.getValue("pricePerHead"))}</b>
    ),
  },
  {
    accessorKey: "dietaryTags",
    header: "Dietary tags",
    cell: ({ row }) => {
      const tags = row.getValue("dietaryTags") as string[];
      if (!tags || tags.length === 0) return "--";
      return (
        <div className="flex flex-wrap gap-1">
          {tags.slice(0, 2).map((tag) => (
            <Badge key={tag} variant={dietTone(tag)}>
              {tag}
            </Badge>
          ))}
          {tags.length > 2 && <Badge variant="grey">+{tags.length - 2}</Badge>}
        </div>
      );
    },
  },
  {
    accessorKey: "isActive",
    header: "Active",
    cell: ({ row }) => {
      const isActive = row.getValue("isActive") as boolean;
      return (
        <Badge variant={isActive ? "teal" : "grey"} dot>
          {isActive ? "Active" : "Inactive"}
        </Badge>
      );
    },
  },
  {
    id: "actions",
    enableHiding: false,
    cell: ({ row }) => <ActionsCell item={row.original} />,
  },
];

// ============================================================
// One dish as a card: picture, name and course, then the price row
// ============================================================

function MenuItemCard({ item }: { item: MenuItem }) {
  const href = `/menu/${item.id}/edit`;
  return (
    <article className={`${LOOK_CARD} group flex min-w-0 flex-col overflow-hidden ${item.isActive ? "" : "opacity-75"}`}>
      <Link href={href} tabIndex={-1} aria-hidden className="block">
        {item.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.imageUrl} alt="" loading="lazy" className="aspect-[16/8] w-full bg-muted object-cover" />
        ) : (
          <div className="flex aspect-[16/5] w-full items-center justify-center bg-[#f6efe9] text-[#b79a86] dark:bg-muted dark:text-muted-foreground">
            <UtensilsIcon className="size-7" aria-hidden />
          </div>
        )}
      </Link>

      <div className="flex items-start justify-between gap-2 px-[17px] pt-4">
        {/* The name's tap area is the whole name-and-course block. */}
        <div className="relative min-w-0">
          <Link
            href={href}
            className="tap-exempt block truncate text-[15.5px] font-[650] leading-snug tracking-[-0.02em] text-foreground outline-none before:absolute before:inset-x-0 before:-inset-y-[4px] hover:text-primary focus-visible:underline"
          >
            {item.name}
          </Link>
          <p className="mt-0.5 truncate text-[12.5px] text-muted-foreground">
            {item.category}
            {item.cuisine ? ` · ${item.cuisine}` : ""}
          </p>
        </div>
        <div className="-mr-1.5 -mt-1">
          <ActionsCell item={item} />
        </div>
      </div>

      <div className="flex-1 px-[17px] pb-3.5 pt-2">
        {item.description && (
          <p className="line-clamp-2 text-[13px] leading-snug text-muted-foreground">{item.description}</p>
        )}
      </div>

      {/* Price per head, then the dietary tags */}
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-[color:var(--look-rule,var(--border))] px-[17px] py-3">
        <p className="shrink-0 text-[14.5px] font-[680] tabular-nums text-primary">
          {formatINR(item.pricePerHead)}
          <span className="ml-1 text-[12px] font-normal text-muted-foreground">/ head</span>
        </p>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          {!item.isActive && (
            <Badge variant="grey" dot>
              Inactive
            </Badge>
          )}
          {item.dietaryTags.slice(0, 2).map((tag) => (
            <Badge key={tag} variant={dietTone(tag)}>
              {tag}
            </Badge>
          ))}
          {item.dietaryTags.length > 2 && <Badge variant="grey">+{item.dietaryTags.length - 2}</Badge>}
        </div>
      </div>
    </article>
  );
}

// ============================================================
// MenuItemsTable Component
// ============================================================

interface MenuItemsTableProps {
  data: MenuItem[];
}

const ALL = "__all__";
type MenuView = "cards" | "list";

export function MenuItemsTable({ data }: MenuItemsTableProps) {
  const [view, setView] = useRememberedState<MenuView>("menu-items:view", "cards", {
    accept: (v) => v === "cards" || v === "list",
  });
  const [category, setCategory] = useRememberedState<string>("menu-items:category", ALL, {
    accept: (v) => v === ALL || data.some((i) => i.category === v),
  });
  // The search box only narrows the dishes already on the page.
  const [query, setQuery] = React.useState("");

  // The courses that have a dish, in the catalog's own order.
  const categories = React.useMemo(() => {
    const present = new Set(data.map((i) => i.category));
    const known = (MENU_CATEGORIES as readonly string[]).filter((c) => present.has(c));
    const other = Array.from(present).filter((c) => !known.includes(c)).sort((a, b) => a.localeCompare(b));
    return [...known, ...other];
  }, [data]);

  const inCategory = React.useMemo(
    () => (category === ALL ? data : data.filter((i) => i.category === category)),
    [data, category],
  );
  const shown = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return inCategory;
    return inCategory.filter((i) =>
      `${i.name} ${i.description ?? ""} ${i.category} ${i.cuisine ?? ""} ${i.dietaryTags.join(" ")}`.toLowerCase().includes(q),
    );
  }, [inCategory, query]);

  const options: SegmentOption<string>[] = [
    { value: ALL, label: "All" },
    ...categories.map((c) => ({ value: c, label: c })),
  ];

  const narrowed = category !== ALL || query.trim() !== "";

  return (
    <div className="space-y-5">
      {/* Course switch on the left; count, search and the view switch on the right */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {categories.length > 0 ? (
          <SegmentedControl
            options={options}
            value={category}
            onChange={setCategory}
            ariaLabel="Filter dishes by course"
            size="sm"
            className="max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          />
        ) : (
          <span />
        )}
        <div className="flex w-full items-center gap-3 sm:w-auto">
          {view === "cards" && (
            <>
              <span className="shrink-0 text-[12.5px] tabular-nums text-muted-foreground max-sm:hidden">
                {shown.length} {shown.length === 1 ? "dish" : "dishes"}
              </span>
              <ListSearch
                placeholder="Search menu"
                aria-label="Search menu"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="sm:w-[246px] md:flex-none"
              />
            </>
          )}
          <ViewTabs
            variant="segment"
            label="Show dishes as"
            value={view}
            onValueChange={setView}
            options={[
              { value: "cards", label: "Cards", icon: LayoutGridIcon },
              { value: "list", label: "List", icon: ListIcon },
            ]}
            className="ml-auto shrink-0"
          />
        </div>
      </div>

      {view === "list" ? (
        // The full table: every column, sorting, the Columns menu and paging.
        <DataTable
          columns={columns}
          data={inCategory}
          searchKey="name"
          searchPlaceholder="Search menu items by name"
          empty={
            <EmptyState
              icon={<UtensilsIcon className="size-6" />}
              title={data.length === 0 ? "No dishes yet" : "No dish matches"}
              description={
                data.length === 0
                  ? "Add the first dish with its course, cuisine and price per head."
                  : "Try another course or a different search."
              }
              className="py-8"
            />
          }
        />
      ) : shown.length === 0 ? (
        <div className={LOOK_CARD}>
          {narrowed ? (
            <EmptyState
              icon={<UtensilsIcon className="size-5" />}
              title="No dish matches"
              description="Try another course or a different search."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setCategory(ALL);
                    setQuery("");
                  }}
                  className={LOOK_BUTTON}
                >
                  Show all dishes
                </button>
              }
            />
          ) : (
            <EmptyState
              icon={<UtensilsIcon className="size-5" />}
              title="No dishes yet"
              description="Add the first dish with its course, cuisine and price per head."
              action={
                <Link href="/menu/new" className={LOOK_BUTTON}>
                  Add dish
                </Link>
              }
            />
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 lg:gap-5">
          {shown.map((item) => (
            <MenuItemCard key={item.id} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}
