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
  ShieldCheckIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  DataTable,
  DataTableColumnHeader,
} from "@/components/shared/data-table";
import { RowTitle } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { deleteInsurancePolicy, markAsClaimed } from "@/actions/insurance.actions";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { formatINR, formatDate } from "@/lib/utils";
import {
  INSURANCE_TYPE_LABELS,
} from "@/lib/constants";
import { ListTab, ListTabs } from "@/components/ui/list-card";

// ============================================================
// Insurance Policy Type
// ============================================================

interface InsurancePolicy {
  id: string;
  provider: string;
  policyNumber: string;
  type: string;
  coverageAmount: number;
  premium: number;
  startDate: string;
  endDate: string;
  status: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  documents: any;
  booking: {
    id: string;
    bookingNumber: string;
    eventName: string;
  } | null;
  venue: {
    id: string;
    name: string;
  } | null;
}

// ============================================================
// Actions Cell
// ============================================================

function ActionsCell({ policy }: { policy: InsurancePolicy }) {
  const router = useRouter();

  const handleDelete = async () => {
    const result = await deleteInsurancePolicy(policy.id);
    if (result.success) {
      toast.success("Insurance policy deleted successfully");
      router.refresh();
    } else {
      toast.error(result.error);
    }
  };

  const handleMarkClaimed = async () => {
    const result = await markAsClaimed(policy.id);
    if (result.success) {
      toast.success("Policy marked as claimed");
      router.refresh();
    } else {
      toast.error(result.error);
    }
  };

  return (
    <AlertDialog>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-xs" className="max-sm:size-10">
            <MoreHorizontalIcon className="size-4" />
            <span className="sr-only">Open menu</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={`/insurance/${policy.id}`}>
              <EyeIcon className="mr-2 size-4" />
              View
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/insurance/${policy.id}/edit`}>
              <PencilIcon className="mr-2 size-4" />
              Edit
            </Link>
          </DropdownMenuItem>
          {policy.status === "ACTIVE" && (
            <DropdownMenuItem onClick={handleMarkClaimed}>
              <ShieldCheckIcon className="mr-2 size-4" />
              Mark as Claimed
            </DropdownMenuItem>
          )}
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
          <AlertDialogTitle>Delete insurance policy</AlertDialogTitle>
          <AlertDialogDescription>
            Are you sure you want to delete policy{" "}
            <span className="font-medium">{policy.policyNumber}</span>? This
            action cannot be undone.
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

// The design's pastel badge families.
const STATUS_TONE: Record<string, "teal" | "grey" | "gold"> = {
  ACTIVE: "teal",
  EXPIRED: "grey",
  CLAIMED: "gold",
};

const columns: ColumnDef<InsurancePolicy>[] = [
  {
    // The kind of cover over the policy number (they were two columns). Still
    // keyed on the number, which the search box and the sort read.
    accessorKey: "policyNumber",
    meta: { label: "Policy" },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Policy" />
    ),
    cell: ({ row }) => {
      const policy = row.original;
      return (
        <RowTitle
          href={`/insurance/${policy.id}`}
          sub={<span className="numeric">{policy.policyNumber}</span>}
        >
          {INSURANCE_TYPE_LABELS[policy.type] ?? policy.type}
        </RowTitle>
      );
    },
  },
  {
    accessorKey: "provider",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Provider" />
    ),
    cell: ({ row }) => <span>{row.getValue("provider")}</span>,
  },
  {
    accessorKey: "coverageAmount",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Coverage" />
    ),
    cell: ({ row }) => (
      <b className="font-[650] tabular-nums text-foreground">
        {formatINR(row.getValue("coverageAmount"))}
      </b>
    ),
  },
  {
    accessorKey: "premium",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Premium" />
    ),
    cell: ({ row }) => (
      <span className="tabular-nums">
        {formatINR(row.getValue("premium"))}
      </span>
    ),
  },
  {
    accessorKey: "startDate",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Start date" />
    ),
    cell: ({ row }) => (
      <span className="whitespace-nowrap">{formatDate(row.getValue("startDate"))}</span>
    ),
  },
  {
    accessorKey: "endDate",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="End date" />
    ),
    cell: ({ row }) => (
      <span className="whitespace-nowrap">{formatDate(row.getValue("endDate"))}</span>
    ),
  },
  {
    accessorKey: "status",
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Status" />
    ),
    cell: ({ row }) => {
      const status = row.getValue("status") as string;
      return (
        <Badge variant={STATUS_TONE[status] ?? "grey"} dot>
          {status.charAt(0) + status.slice(1).toLowerCase()}
        </Badge>
      );
    },
    filterFn: (row, id, value) => value === row.getValue(id),
  },
  {
    id: "linked",
    header: "Linked to",
    cell: ({ row }) => {
      const policy = row.original;
      if (policy.booking) {
        return (
          <Link
            href={`/bookings/${policy.booking.id}`}
            className="numeric text-[12.5px] font-[600] text-primary underline-offset-4 hover:underline"
          >
            {policy.booking.bookingNumber}
          </Link>
        );
      }
      if (policy.venue) {
        return (
          <span>{policy.venue.name}</span>
        );
      }
      return <span className="text-muted-foreground">—</span>;
    },
  },
  {
    id: "actions",
    enableHiding: false,
    cell: ({ row }) => <ActionsCell policy={row.original} />,
  },
];

// ============================================================
// InsuranceTable Component
// ============================================================

interface InsuranceTableProps {
  data: InsurancePolicy[];
}

export function InsuranceTable({ data }: InsuranceTableProps) {
  const [statusFilter, setStatusFilter] = useRememberedState<string>("insurance-table:status", "all", {
    accept: (v) => ["all", "ACTIVE", "EXPIRED", "CLAIMED"].includes(v),
  });
  const [typeFilter, setTypeFilter] = useRememberedState<string>("insurance-table:type", "all", {
    accept: (v) => ["all", "EVENT_LIABILITY", "PROPERTY", "CANCELLATION", "WEATHER"].includes(v),
  });

  const filteredData = React.useMemo(() => {
    let result = data;
    if (statusFilter !== "all") {
      result = result.filter((p) => p.status === statusFilter);
    }
    if (typeFilter !== "all") {
      result = result.filter((p) => p.type === typeFilter);
    }
    return result;
  }, [data, statusFilter, typeFilter]);

  // Status is the list card's tab row; the type picker stays in the toolbar.
  const statusTabs = (
    <ListTabs label="Policies by status">
      {(
        [
          ["all", "All"],
          ["ACTIVE", "Active"],
          ["EXPIRED", "Expired"],
          ["CLAIMED", "Claimed"],
        ] as const
      ).map(([value, label]) => (
        <ListTab
          key={value}
          active={statusFilter === value}
          count={value === "all" ? data.length : data.filter((p) => p.status === value).length}
          onClick={() => setStatusFilter(value)}
        >
          {label}
        </ListTab>
      ))}
    </ListTabs>
  );

  const filterToolbar = (
    <Select value={typeFilter} onValueChange={setTypeFilter}>
      <SelectTrigger className="w-[180px]" aria-label="Policy type">
        <SelectValue placeholder="All types" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All types</SelectItem>
        <SelectItem value="EVENT_LIABILITY">Event liability</SelectItem>
        <SelectItem value="PROPERTY">Property</SelectItem>
        <SelectItem value="CANCELLATION">Cancellation</SelectItem>
        <SelectItem value="WEATHER">Weather</SelectItem>
      </SelectContent>
    </Select>
  );

  return (
    <DataTable
      columns={columns}
      data={filteredData}
      searchKey="policyNumber"
      searchPlaceholder="Search by policy number"
      tabs={statusTabs}
      toolbarExtra={filterToolbar}
      empty={
        <EmptyState
          icon={<ShieldCheckIcon className="size-5" />}
          title={data.length === 0 ? "No policies yet" : "No policies match"}
          description={
            data.length === 0
              ? "Use Add policy above to record the first policy, its premium and what it covers."
              : "Choose the All tab or All types to see every policy."
          }
        />
      }
    />
  );
}
