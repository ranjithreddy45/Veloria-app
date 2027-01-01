"use client";

import * as React from "react";
import { type ColumnDef } from "@tanstack/react-table";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  MoreHorizontalIcon,
  PencilIcon,
  TrashIcon,
  EyeIcon,
  BoxesIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  DataTable,
  DataTableColumnHeader,
} from "@/components/shared/data-table";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ListTab, ListTabs } from "@/components/ui/list-card";
import { RowTitle } from "@/components/ui/table";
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
import { deleteResource } from "@/actions/resource.actions";
import { RESOURCE_TYPE_LABELS } from "@/lib/constants";
import { formatINR } from "@/lib/utils";

// ============================================================
// Resource Type (matching Prisma Resource model)
// ============================================================

interface Resource {
  id: string;
  name: string;
  type: string;
  description: string | null;
  isAvailable: boolean;
  hourlyRate: number | null;
  createdAt: string;
  _count: {
    allocations: number;
  };
}

// ============================================================
// Actions Cell
// ============================================================

function ActionsCell({ resource }: { resource: Resource }) {
  const router = useRouter();

  const handleDelete = async () => {
    const result = await deleteResource(resource.id);
    if (result.success) {
      toast.success("Resource deleted successfully");
      router.refresh();
    } else {
      toast.error(result.error);
    }
  };

  return (
    <AlertDialog>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-xs">
            <MoreHorizontalIcon className="size-4" />
            <span className="sr-only">Open menu</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={`/resources/${resource.id}`}>
              <EyeIcon className="mr-2 size-4" />
              View
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/resources/${resource.id}/edit`}>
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
          <AlertDialogTitle>Delete resource</AlertDialogTitle>
          <AlertDialogDescription>
            Are you sure you want to delete{" "}
            <span className="font-medium">{resource.name}</span>? This action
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

// ============================================================
// Columns Definition
// ============================================================

const columns: ColumnDef<Resource>[] = [
  {
    accessorKey: "name",
    meta: { label: "Resource" },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Resource" />
    ),
    cell: ({ row }) => {
      const resource = row.original;
      return (
        <RowTitle href={`/resources/${resource.id}`} sub={resource.description || undefined}>
          {resource.name}
        </RowTitle>
      );
    },
  },
  {
    accessorKey: "type",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Type" />
    ),
    cell: ({ row }) => (
      <span>
        {RESOURCE_TYPE_LABELS[row.getValue("type") as string] ??
          row.getValue("type")}
      </span>
    ),
  },
  {
    accessorKey: "hourlyRate",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Hourly rate" />
    ),
    cell: ({ row }) => {
      const rate = row.getValue("hourlyRate") as number | null;
      return (
        <span className="numeric">
          {rate !== null && rate !== undefined ? formatINR(rate) : "--"}
        </span>
      );
    },
  },
  {
    accessorKey: "isAvailable",
    header: "Availability",
    cell: ({ row }) => {
      const available = row.getValue("isAvailable") as boolean;
      return available ? (
        <Badge variant="teal" dot>
          Available
        </Badge>
      ) : (
        <Badge variant="gold" dot>
          Not available
        </Badge>
      );
    },
  },
  {
    accessorKey: "_count.allocations",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Allocations" />
    ),
    cell: ({ row }) => {
      const count = row.original._count.allocations;
      return <span className="numeric">{count}</span>;
    },
  },
  {
    id: "actions",
    enableHiding: false,
    cell: ({ row }) => <ActionsCell resource={row.original} />,
  },
];

// ============================================================
// ResourcesTable Component
// ============================================================

interface ResourcesTableProps {
  data: Resource[];
}

type Tab = "all" | "available" | "unavailable";

export function ResourcesTable({ data }: ResourcesTableProps) {
  // The design's pill tabs: they only narrow the rows already on the page.
  const [tab, setTab] = React.useState<Tab>("all");
  const available = React.useMemo(() => data.filter((r) => r.isAvailable), [data]);
  const unavailable = React.useMemo(() => data.filter((r) => !r.isAvailable), [data]);
  const shown = tab === "available" ? available : tab === "unavailable" ? unavailable : data;

  return (
    <DataTable
      columns={columns}
      data={shown}
      searchKey="name"
      searchPlaceholder="Search resources"
      tabs={
        <ListTabs label="Resources by availability">
          <ListTab active={tab === "all"} count={data.length} onClick={() => setTab("all")}>
            All
          </ListTab>
          <ListTab active={tab === "available"} count={available.length} onClick={() => setTab("available")}>
            Available
          </ListTab>
          <ListTab active={tab === "unavailable"} count={unavailable.length} onClick={() => setTab("unavailable")}>
            Not available
          </ListTab>
        </ListTabs>
      }
      empty={
        <EmptyState
          icon={<BoxesIcon className="size-6" />}
          title={data.length === 0 ? "No resources yet" : "No resource matches"}
          description={
            data.length === 0
              ? "Add staff, equipment, vehicles or add-ons with Add resource, then allocate them to bookings."
              : "Try another tab or a different search."
          }
          className="py-8"
        />
      }
    />
  );
}
