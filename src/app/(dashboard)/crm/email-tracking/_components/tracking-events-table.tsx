"use client";

import * as React from "react";
import { type ColumnDef } from "@tanstack/react-table";
import { ExternalLinkIcon, MailOpenIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, ListTab, ListTabs } from "@/components/ui/list-card";
import { RowOpen, RowTitle } from "@/components/ui/table";
import { DataTable, DataTableColumnHeader } from "@/components/shared/data-table";
import { LOOK_CARD_HEAD, LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import { INDIA_TZ } from "@/lib/india-time";
import type { TrackingEventRow } from "@/schemas/email-tracking.schema";
import { useRememberedState } from "@/hooks/use-remembered-state";

// ============================================================
// Activity history: every recorded open and link click, in one list card
// (heading, All | Opened | Clicked, search, rows, pages).
// ============================================================

interface TrackingEventsTableProps {
  data: TrackingEventRow[];
  /** The line under "No opens or clicks yet" when there is nothing to list at all. */
  emptyNote?: string;
}

function formatDate(dateStr: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: INDIA_TZ,
  }).format(new Date(dateStr));
}

// Recipient, subject, date and activity come first, as in the design; the link
// and the IP follow (a narrow window scrolls the table sideways inside its card).
const columns: ColumnDef<TrackingEventRow>[] = [
  {
    accessorKey: "recipientEmail",
    meta: { label: "Recipient" },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Recipient" />
    ),
    cell: ({ row }) => {
      const email = row.getValue("recipientEmail") as string;
      const contactId = row.original.contactId;
      return (
        <RowTitle lead={<Face name={email} seed={email} />} href={contactId ? `/contacts/${contactId}` : undefined}>
          {email}
        </RowTitle>
      );
    },
  },
  {
    accessorKey: "subject",
    meta: { label: "Subject" },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Subject" />
    ),
    cell: ({ row }) => {
      const subject = row.getValue("subject") as string | null;
      return <span className="block max-w-[190px] truncate">{subject || "—"}</span>;
    },
  },
  {
    accessorKey: "occurredAt",
    meta: { label: "Date" },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Date" />
    ),
    cell: ({ row }) => (
      <span className="whitespace-nowrap">{formatDate(row.getValue("occurredAt") as string)}</span>
    ),
  },
  {
    accessorKey: "type",
    meta: { label: "Activity" },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Activity" />
    ),
    cell: ({ row }) =>
      row.getValue("type") === "EMAIL_OPEN" ? (
        <Badge variant="gold" dot>Opened</Badge>
      ) : (
        <Badge variant="teal" dot>Clicked</Badge>
      ),
    filterFn: (row, _id, filterValue) => {
      if (!filterValue || filterValue === "ALL") return true;
      return row.getValue("type") === filterValue;
    },
  },
  {
    accessorKey: "linkUrl",
    header: "Link",
    cell: ({ row }) => {
      const url = row.getValue("linkUrl") as string | null;
      if (!url) return <span className="text-muted-foreground">—</span>;
      return (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex max-w-[200px] items-center gap-1 truncate font-[570] text-primary underline-offset-4 hover:underline"
        >
          {url.replace(/^https?:\/\//, "").slice(0, 30)}
          <ExternalLinkIcon className="size-3 shrink-0" aria-hidden />
        </a>
      );
    },
  },
  {
    accessorKey: "ipAddress",
    header: "IP",
    cell: ({ row }) => (
      <span className="font-mono text-[12px] text-muted-foreground">
        {(row.getValue("ipAddress") as string) || "—"}
      </span>
    ),
  },
  {
    id: "actions",
    enableHiding: false,
    cell: ({ row }) => {
      const contactId = row.original.contactId;
      return contactId ? <RowOpen href={`/contacts/${contactId}`} label={`Open ${row.original.recipientEmail}`} /> : null;
    },
  },
];

const TABS = [
  { label: "All", value: "ALL" },
  { label: "Opened", value: "EMAIL_OPEN" },
  { label: "Clicked", value: "LINK_CLICK" },
] as const;

export function TrackingEventsTable({ data, emptyNote }: TrackingEventsTableProps) {
  const [filterType, setFilterType] = useRememberedState<string>("tracking-events-table:type", "ALL", {
    accept: (v) => v === "ALL" || v === "EMAIL_OPEN" || v === "LINK_CLICK",
  });

  const counts = React.useMemo(() => {
    let opened = 0;
    for (const event of data) if (event.type === "EMAIL_OPEN") opened++;
    return { ALL: data.length, EMAIL_OPEN: opened, LINK_CLICK: data.length - opened };
  }, [data]);

  const filteredData = React.useMemo(() => {
    if (filterType === "ALL") return data;
    return data.filter((event) => event.type === filterType);
  }, [data, filterType]);

  const head = (
    <>
      <header className={`${LOOK_CARD_HEAD} max-md:px-0 max-md:pt-0 sm:pb-0`}>
        <h2 className={LOOK_CARD_TITLE}>Activity history</h2>
        <span className="text-[12.5px] text-muted-foreground">
          {filteredData.length.toLocaleString("en-IN")} {filteredData.length === 1 ? "record" : "records"}
        </span>
      </header>
      <ListTabs label="Activity by kind">
        {TABS.map((tab) => (
          <ListTab key={tab.value} active={filterType === tab.value} count={counts[tab.value]} onClick={() => setFilterType(tab.value)}>
            {tab.label}
          </ListTab>
        ))}
      </ListTabs>
    </>
  );

  return (
    <DataTable
      columns={columns}
      data={filteredData}
      searchKey="recipientEmail"
      searchPlaceholder="Search by recipient"
      tabs={head}
      empty={
        <EmptyState
          icon={<MailOpenIcon />}
          title={data.length === 0 ? "No opens or clicks yet" : "Nothing matches"}
          description={data.length === 0 ? emptyNote : "Try another recipient, or choose All."}
          className="py-10"
        />
      }
    />
  );
}
