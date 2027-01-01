"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ColumnDef } from "@tanstack/react-table";
import {
  MoreHorizontalIcon,
  PencilIcon,
  ReceiptTextIcon,
  StarIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";

import {
  DataTable,
  DataTableColumnHeader,
} from "@/components/shared/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RowTitle } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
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
} from "@/components/ui/alert-dialog";
import { formatINR } from "@/lib/utils";
import { deleteRatePlan } from "@/actions/pricing.actions";

// ============================================================
// Types
// ============================================================

interface RatePlanRow {
  id: string;
  name: string;
  description: string | null;
  baseRate: number;
  perGuestRate: number;
  isDefault: boolean;
  isActive: boolean;
  venue: { id: string; name: string } | null;
  createdAt: string;
}

interface RatePlansTableProps {
  data: RatePlanRow[];
  /** The tab strip, drawn at the top of this list card. */
  tabs?: React.ReactNode;
}

// ============================================================
// RatePlansTable Component
// ============================================================

export function RatePlansTable({ data, tabs }: RatePlansTableProps) {
  const router = useRouter();
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [confirmPlan, setConfirmPlan] = React.useState<RatePlanRow | null>(
    null
  );

  async function handleDelete(planId: string) {
    setDeletingId(planId);
    try {
      const result = await deleteRatePlan(planId);
      if (result.success) {
        toast.success("Rate plan deleted successfully");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to delete rate plan");
    } finally {
      setDeletingId(null);
      setConfirmPlan(null);
    }
  }

  const columns: ColumnDef<RatePlanRow, unknown>[] = [
    {
      accessorKey: "name",
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Plan name" />
      ),
      cell: ({ row }) => (
        <div className="flex items-center gap-2.5">
          <RowTitle
            href={`/pricing/rate-plans/${row.original.id}/edit`}
            sub={row.original.venue?.name || "All Venues"}
          >
            {row.original.name}
          </RowTitle>
          {row.original.isDefault && (
            <Badge variant="gold">
              <StarIcon aria-hidden />
              Default
            </Badge>
          )}
        </div>
      ),
    },
    {
      accessorKey: "description",
      header: "Description",
      cell: ({ row }) => (
        <span className="block max-w-[280px] truncate text-muted-foreground">
          {row.original.description || "--"}
        </span>
      ),
    },
    {
      accessorKey: "baseRate",
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Base rate" />
      ),
      cell: ({ row }) => (
        <b className="tabular-nums">{formatINR(row.original.baseRate)}</b>
      ),
    },
    {
      accessorKey: "perGuestRate",
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Per guest" />
      ),
      cell: ({ row }) => (
        <b className="tabular-nums">{formatINR(row.original.perGuestRate)}</b>
      ),
    },
    {
      accessorKey: "isActive",
      header: "Status",
      cell: ({ row }) => (
        <Badge variant={row.original.isActive ? "teal" : "grey"} dot>
          {row.original.isActive ? "Active" : "Inactive"}
        </Badge>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => {
        const plan = row.original;
        const isDeleting = deletingId === plan.id;

        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-10 md:size-8" disabled={isDeleting}>
                <MoreHorizontalIcon className="size-4" />
                <span className="sr-only">Actions for {plan.name}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuItem asChild>
                <Link href={`/pricing/rate-plans/${plan.id}/edit`}>
                  <PencilIcon className="mr-2 size-4" />
                  Edit
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-red-600 focus:text-red-600"
                onSelect={(e) => {
                  e.preventDefault();
                  setConfirmPlan(plan);
                }}
                disabled={isDeleting}
              >
                <Trash2Icon className="mr-2 size-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];

  return (
    <>
      <DataTable
        columns={columns}
        data={data}
        searchKey="name"
        searchPlaceholder="Search rate plans"
        tabs={tabs}
        empty={
          <EmptyState
            icon={<ReceiptTextIcon className="size-5" />}
            title="No rate plan here"
            description="A rate plan holds a venue's base rate and its rate per guest. Add one from Rate plans."
          />
        }
      />
      <AlertDialog
        open={confirmPlan !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmPlan(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete rate plan?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the rate plan
              {confirmPlan ? ` "${confirmPlan.name}"` : ""}. This action cannot
              be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingId !== null}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 text-white hover:bg-red-700 focus:ring-red-600"
              disabled={deletingId !== null}
              onClick={(e) => {
                e.preventDefault();
                if (confirmPlan) handleDelete(confirmPlan.id);
              }}
            >
              {deletingId !== null ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
