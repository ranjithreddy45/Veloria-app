"use client";

import * as React from "react";
import Link from "next/link";
import { FileTextIcon } from "lucide-react";
import { IconTile, ListBody, ListCard, ListFooter, ListSearch, ListTab, ListTabs, ListToolbar } from "@/components/ui/list-card";
import { StatusPill } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { INDIA_TZ } from "@/lib/india-time";
import {
  RowTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowChevron,
} from "@/components/ui/table";

const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

export const QUOTE_STATUS_META: Record<string, { label: string; hue: "slate" | "amber" | "emerald" | "blue" | "rose" | "violet" }> = {
  DRAFT: { label: "Draft", hue: "slate" },
  PENDING_APPROVAL: { label: "Pending approval", hue: "amber" },
  APPROVED: { label: "Approved", hue: "emerald" },
  SENT: { label: "Sent", hue: "blue" },
  REJECTED: { label: "Rejected", hue: "rose" },
  CONVERTED: { label: "Booked", hue: "violet" },
};
const statusMeta = (s: string) => QUOTE_STATUS_META[s] ?? { label: s, hue: "slate" as const };

export interface QuotationListRow {
  id: string;
  quoteNumber: string;
  status: string;
  clientName: string | null;
  occasion: string | null;
  eventDate: string | null;
  guestCount: number;
  grandTotal: string | number;
  createdAt: string;
  createdBy?: { name: string | null } | null;
  contact?: { firstName: string; lastName: string } | null;
  /** Replaced by a newer version — shown, but left out of quoted-value totals. */
  supersededById?: string | null;
  quoteGroupId?: string | null;
  tierLabel?: string | null;
  /** In-place edits since approval. */
  revisionCount?: number;
  /** One event per lead in the quoted-value total. */
  leadId?: string | null;
}

// The tabs of the list card, in the order a quotation moves through them.
const TAB_ORDER = ["PENDING_APPROVAL", "APPROVED", "SENT", "CONVERTED", "DRAFT", "REJECTED"] as const;

const clientOf = (r: QuotationListRow) =>
  r.clientName || [r.contact?.firstName, r.contact?.lastName].filter(Boolean).join(" ") || "";

export function QuotationsTable({ rows: allRows }: { rows: QuotationListRow[] }) {
  // The tab and the search box only narrow what is shown: the same rows, loaded once.
  const [tab, setTab] = React.useState<string>("ALL");
  const [query, setQuery] = React.useState("");

  const counts = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const r of allRows) m.set(r.status, (m.get(r.status) ?? 0) + 1);
    return m;
  }, [allRows]);
  // A status outside the known six still gets its tab, so no row is ever hidden.
  const tabs = [
    ...TAB_ORDER.filter((k) => counts.has(k)),
    ...[...counts.keys()].filter((k) => !(TAB_ORDER as readonly string[]).includes(k)),
  ];

  const rows = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRows.filter((r) => {
      if (tab !== "ALL" && r.status !== tab) return false;
      if (!q) return true;
      return [r.quoteNumber, clientOf(r), r.occasion ?? ""].some((v) => v.toLowerCase().includes(q));
    });
  }, [allRows, tab, query]);

  if (allRows.length === 0) {
    return (
      <ListCard>
        <ListBody>
          <EmptyState
            icon={<FileTextIcon />}
            title="No quotations yet"
            description="Price an event with New quotation, send it for approval, then share the customer copy. Every quotation you build is listed here."
          />
        </ListBody>
      </ListCard>
    );
  }

  return (
    <ListCard>
      <ListTabs label="Quotations by status">
        <ListTab active={tab === "ALL"} count={allRows.length} onClick={() => setTab("ALL")}>
          All
        </ListTab>
        {tabs.map((k) => (
          <ListTab key={k} active={tab === k} count={counts.get(k) ?? 0} onClick={() => setTab(k)}>
            {statusMeta(k).label}
          </ListTab>
        ))}
      </ListTabs>
      <ListToolbar>
        <ListSearch
          placeholder="Search customer, quote number or occasion"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </ListToolbar>
      <ListBody>
      {rows.length === 0 && (
        <EmptyState
          className="py-10"
          icon={<FileTextIcon />}
          title="No quotations match"
          description="Try another tab or clear the search."
        />
      )}
      {/* This screen does NOT use the shared DataTable (it renders a plain
          <Table>), so it does not inherit the shell's stacked-card treatment.
          Seven columns force a sideways drag at 375px and push the total
          off-screen, so below `md` each quote is a tappable two-line row. */}
      <ul
        className={
          rows.length === 0
            ? "hidden"
            : "divide-y divide-[color:var(--look-rule,var(--border))] md:hidden"
        }
      >
        {rows.map((r) => {
          const client = clientOf(r) || "—";
          return (
            <li key={r.id}>
              <Link
                href={`/quotations/${r.id}`}
                className="block space-y-2 px-[15px] py-3.5 transition-colors active:bg-muted/50"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[13.7px] font-[620] tracking-[-0.012em] text-foreground">{client}</p>
                    <p className="numeric mt-[3px] text-[12px] text-muted-foreground">{r.quoteNumber}</p>
                  </div>
                  {/* shrink-0: the total is the reason this list exists, so it
                      must never be the thing that gets clipped. */}
                  <p className="numeric shrink-0 text-[14px] font-[650] text-foreground">{inr(Number(r.grandTotal))}</p>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
                  <StatusPill {...statusMeta(r.status)} size="xs" />
                  {r.supersededById && <StatusPill label="Superseded" hue="amber" size="xs" />}
                  {r.occasion && <span className="truncate">{r.occasion}</span>}
                  {r.eventDate && (
                    <span className="numeric">
                      {new Date(r.eventDate).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                        timeZone: INDIA_TZ,
                      })}
                    </span>
                  )}
                  {r.guestCount ? <span className="numeric">{r.guestCount} guests</span> : null}
                  {(r.revisionCount ?? 0) > 0 && (
                    <span>
                      edited <span className="numeric">{r.revisionCount}</span>×
                    </span>
                  )}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>

      <div className={rows.length === 0 ? "hidden" : "hidden md:block"}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Quotation</TableHead>
            <TableHead>Occasion</TableHead>
            <TableHead>Event date</TableHead>
            <TableHead className="text-right">Guests</TableHead>
            <TableHead className="text-right">Total</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="w-[34px]">
              <span className="sr-only">Open</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const client =
              r.clientName ||
              [r.contact?.firstName, r.contact?.lastName].filter(Boolean).join(" ") ||
              "—";
            return (
              <TableRow key={r.id}>
                <TableCell>
                  <RowTitle
                    href={`/quotations/${r.id}`}
                    lead={
                      <IconTile tone="pink">
                        <FileTextIcon />
                      </IconTile>
                    }
                    sub={<span className="numeric">{r.quoteNumber}</span>}
                  >
                    {client}
                  </RowTitle>
                </TableCell>
                <TableCell>{r.occasion || "—"}</TableCell>
                <TableCell className="numeric">
                  {r.eventDate
                    ? new Date(r.eventDate).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                        timeZone: INDIA_TZ,
                      })
                    : "—"}
                </TableCell>
                <TableCell className="numeric text-right">{r.guestCount || "—"}</TableCell>
                <TableCell className="numeric text-right">
                  <b>{inr(Number(r.grandTotal))}</b>
                </TableCell>
                <TableCell>
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <StatusPill {...statusMeta(r.status)} />
                    {r.supersededById && <StatusPill label="Superseded" hue="amber" />}
                    {(r.revisionCount ?? 0) > 0 && (
                      <span className="text-[11px] text-muted-foreground">
                        edited <span className="numeric">{r.revisionCount}</span>×
                      </span>
                    )}
                  </span>
                </TableCell>
                <TableRowChevron href={`/quotations/${r.id}`} label={`Open ${r.quoteNumber}`} />
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      </div>
      </ListBody>
      <ListFooter>
        <span className="tabular-nums">
          {rows.length === allRows.length
            ? `${allRows.length.toLocaleString("en-IN")} quotation${allRows.length === 1 ? "" : "s"}`
            : `${rows.length.toLocaleString("en-IN")} of ${allRows.length.toLocaleString("en-IN")} quotations`}
        </span>
      </ListFooter>
    </ListCard>
  );
}
