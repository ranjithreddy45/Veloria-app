"use client";

// ============================================================
// InvoicesView — client shell for the Invoices landing. Owns the faceted
// filter state (Status + Month), and lays out the FacetFilterRail next to the
// data table. Stat strip + header live in the server page; this only handles
// the interactive filter → table flow.
// ============================================================

import { formatEventDay } from "@/lib/finance/event-day";
import * as React from "react";
import { format } from "date-fns";
import { istWallClock } from "@/lib/india-time";
import { FacetFilterRail, type FacetDef } from "@/components/shared/facet-filter-rail";
import { ListTab, ListTabs } from "@/components/ui/list-card";
import { InvoicesTable, type InvoiceRow, type InvoiceRowActions } from "./invoices-table";

const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  SENT: "Sent",
  PARTIALLY_PAID: "Partially paid",
  PAID: "Paid",
  OVERDUE: "Overdue",
  CANCELLED: "Cancelled",
  REFUNDED: "Refunded",
};

// The tab row of the list card: the statuses Finance works through most. The
// rarer ones (cancelled, refunded) stay under "Filter by".
const TABS = [
  { key: "ALL", label: "All" },
  { key: "OVERDUE", label: "Overdue" },
  { key: "PARTIALLY_PAID", label: "Partially paid" },
  { key: "SENT", label: "Sent" },
  { key: "PAID", label: "Paid" },
  { key: "DRAFT", label: "Draft" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

export function InvoicesView({ data, actions }: { data: InvoiceRow[]; actions?: InvoiceRowActions }) {
  const [filtered, setFiltered] = React.useState<InvoiceRow[]>(data);
  const [tab, setTab] = React.useState<TabKey>("ALL");

  const counts = React.useMemo(() => {
    const byStatus = new Map<string, number>();
    for (const inv of data) byStatus.set(inv.status, (byStatus.get(inv.status) ?? 0) + 1);
    return byStatus;
  }, [data]);
  const inTab = React.useMemo(
    () => (tab === "ALL" ? data : data.filter((inv) => inv.status === tab)),
    [data, tab]
  );

  const facets = React.useMemo<FacetDef<InvoiceRow>[]>(
    () => [
      {
        key: "status",
        label: "Status",
        get: (inv) => inv.status,
        format: (v) => STATUS_LABEL[v] ?? v.replace(/_/g, " "),
      },
      {
        key: "month",
        label: "Month",
        get: (inv) =>
          inv.issueDate ? format(istWallClock(inv.issueDate), "MMM yyyy") : null,
        max: 8,
      },
      {
        // Which month the event is in, to chase payments before events.
        key: "eventMonth",
        label: "Event month",
        get: (inv) => formatEventDay(inv.eventDate)?.slice(3) ?? null,
        max: 8,
      },
    ],
    []
  );

  return (
    <InvoicesTable
      data={filtered}
      actions={actions}
      tabs={
        <ListTabs label="Invoices by status">
          {TABS.map((t) => (
            <ListTab
              key={t.key}
              active={tab === t.key}
              count={t.key === "ALL" ? data.length : (counts.get(t.key) ?? 0)}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </ListTab>
          ))}
        </ListTabs>
      }
      toolbarStart={<FacetFilterRail items={inTab} facets={facets} onChange={setFiltered} />}
    />
  );
}
