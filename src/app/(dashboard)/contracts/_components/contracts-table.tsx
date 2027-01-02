"use client";

import * as React from "react";
import Link from "next/link";
import { type ColumnDef } from "@tanstack/react-table";
import { format } from "date-fns";
import { istDayHasPassed, istWallClock } from "@/lib/india-time";
import {
  FileSignatureIcon,
  MoreHorizontalIcon,
  EyeIcon,
  PencilIcon,
  SendIcon,
  Trash2Icon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  DataTable,
  DataTableColumnHeader,
} from "@/components/shared/data-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { IconTile, ListTab, ListTabs } from "@/components/ui/list-card";
import { RowOpen, RowTitle } from "@/components/ui/table";
import { CONTRACT_STATUS_COLORS } from "@/lib/constants";
import { sendContract, deleteContract } from "@/actions/contract.actions";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

// ============================================================
// Types
// ============================================================

type ContractRow = {
  id: string;
  title: string;
  status: string;
  sentAt: Date | string | null;
  signedAt: Date | string | null;
  expiresAt: Date | string | null;
  signerName: string | null;
  signerEmail: string | null;
  createdAt: Date | string;
  contact: {
    id: string;
    firstName: string;
    lastName: string;
    company?: string | null;
  };
  booking?: {
    id: string;
    bookingNumber: string;
    eventName: string;
  } | null;
  template?: {
    id: string;
    name: string;
  } | null;
};

// ============================================================
// Columns
// ============================================================

function useColumns(): ColumnDef<ContractRow, unknown>[] {
  const router = useRouter();

  const handleSend = async (id: string) => {
    const result = await sendContract(id);
    if (result.success) {
      if ("warning" in result && result.warning) {
        toast.warning(result.warning);
      } else {
        toast.success("Contract sent successfully");
      }
      router.refresh();
    } else {
      toast.error(result.error || "Failed to send contract");
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to delete this draft contract?"))
      return;
    const result = await deleteContract(id);
    if (result.success) {
      toast.success("Contract deleted");
      router.refresh();
    } else {
      toast.error(result.error || "Failed to delete contract");
    }
  };

  return [
    {
      accessorKey: "title",
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Contract" />
      ),
      // The contract's title over the customer it is for (and their company).
      cell: ({ row }) => {
        const c = row.original.contact;
        const who = [`${c.firstName} ${c.lastName}`.trim(), c.company].filter(Boolean).join(" · ");
        return (
          <RowTitle
            href={`/contracts/${row.original.id}`}
            lead={
              <IconTile tone="pink">
                <FileSignatureIcon />
              </IconTile>
            }
            sub={who || undefined}
          >
            {row.original.title}
          </RowTitle>
        );
      },
    },
    {
      accessorKey: "signerName",
      header: "Signer",
      cell: ({ row }) => {
        const name = row.original.signerName;
        const email = row.original.signerEmail;
        if (!name && !email)
          return <span className="text-muted-foreground">—</span>;
        return (
          <div>
            {name && <div className="text-sm">{name}</div>}
            {email && (
              <div className="text-xs text-muted-foreground">{email}</div>
            )}
          </div>
        );
      },
    },
    {
      accessorKey: "booking",
      header: "Booking",
      cell: ({ row }) => {
        const b = row.original.booking;
        if (!b) return <span className="text-muted-foreground">—</span>;
        return (
          <div>
            <div className="text-sm">{b.bookingNumber}</div>
            <div className="text-xs text-muted-foreground">{b.eventName}</div>
          </div>
        );
      },
    },
    {
      accessorKey: "createdAt",
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Created" />
      ),
      cell: ({ row }) =>
        format(istWallClock(row.original.createdAt), "dd MMM yyyy"),
    },
    {
      accessorKey: "expiresAt",
      header: "Expires",
      cell: ({ row }) => {
        const d = row.original.expiresAt;
        if (!d) return <span className="text-muted-foreground">—</span>;
        // Same rule as signing: the expiry day lasts until midnight in India.
        const isExpired = istDayHasPassed(d);
        return (
          <span className={isExpired ? "text-red-600 font-medium" : ""}>
            {format(istWallClock(d), "dd MMM yyyy")}
          </span>
        );
      },
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.status}
          colorMap={CONTRACT_STATUS_COLORS}
        />
      ),
    },
    {
      id: "actions",
      cell: ({ row }) => {
        const contract = row.original;
        return (
          // The row menu, then the chevron that opens the contract (the design's row end).
          <div className="flex items-center justify-end gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" className="max-md:size-10">
                <MoreHorizontalIcon className="size-4" />
                <span className="sr-only">Open menu</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <Link href={`/contracts/${contract.id}`}>
                  <EyeIcon className="mr-2 size-4" />
                  View
                </Link>
              </DropdownMenuItem>
              {contract.status === "DRAFT" && (
                <>
                  <DropdownMenuItem asChild>
                    <Link href={`/contracts/${contract.id}/edit`}>
                      <PencilIcon className="mr-2 size-4" />
                      Edit
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => handleSend(contract.id)}
                  >
                    <SendIcon className="mr-2 size-4" />
                    Send contract
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => handleDelete(contract.id)}
                    className="text-destructive focus:text-destructive"
                  >
                    <Trash2Icon className="mr-2 size-4" />
                    Delete
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <RowOpen href={`/contracts/${contract.id}`} label={`Open ${contract.title}`} />
          </div>
        );
      },
    },
  ];
}

// ============================================================
// ContractsTable Component
// ============================================================

interface ContractsTableProps {
  data: ContractRow[];
}

// "PARTIALLY_SIGNED" reads as "Partially signed" on its tab.
const tabWord = (status: string) => {
  if (status === "SENT") return "Awaiting signature";
  const words = status.replace(/_+/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const TAB_ORDER = ["DRAFT", "SENT", "SIGNED"];

export function ContractsTable({ data }: ContractsTableProps) {
  const columns = useColumns();
  // The tabs only narrow what is shown: the same rows, loaded once.
  const [tab, setTab] = React.useState("ALL");
  const counts = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const c of data) m.set(c.status, (m.get(c.status) ?? 0) + 1);
    return m;
  }, [data]);
  const tabs = [...TAB_ORDER.filter((k) => counts.has(k)), ...[...counts.keys()].filter((k) => !TAB_ORDER.includes(k))];
  const rows = React.useMemo(() => (tab === "ALL" ? data : data.filter((c) => c.status === tab)), [data, tab]);

  return (
    <DataTable
      columns={columns}
      data={rows}
      searchKey="title"
      searchPlaceholder="Search contract title"
      tabs={
        <ListTabs label="Contracts by status">
          <ListTab active={tab === "ALL"} count={data.length} onClick={() => setTab("ALL")}>
            All
          </ListTab>
          {tabs.map((k) => (
            <ListTab key={k} active={tab === k} count={counts.get(k) ?? 0} onClick={() => setTab(k)}>
              {tabWord(k)}
            </ListTab>
          ))}
        </ListTabs>
      }
    />
  );
}
