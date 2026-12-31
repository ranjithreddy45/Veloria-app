"use client";

import * as React from "react";
import Link from "next/link";
import { FileTextIcon } from "lucide-react";
import { ListBody, ListCard, ListFooter, ListSearch, ListTab, ListTabs, ListToolbar } from "@/components/ui/list-card";
import { StatusPill } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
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
            description="Build your first quotation with the calculator, submit it for approval, then send it to the customer."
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
          placeholder="Search quote number, client or occasion"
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
          Seven columns force a sideways drag at 375px and push the Grand Total
          off-screen, so below `md` each quote becomes a tappable card. */}
      <ul className={rows.length === 0 ? "hidden" : "divide-y divide-border border-t border-border md:hidden"}>
        {rows.map((r) => {
          const client =
            r.clientName ||
            [r.contact?.firstName, r.contact?.lastName].filter(Boolean).join(" ") ||
            "—";
          return (
            <li key={r.id}>
              <Link
                href={`/quotations/${r.id}`}
                className="block space-y-2 py-3.5 transition-colors active:bg-muted/50"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="numeric text-body font-semibold">
                      {r.quoteNumber}
                    </p>
                    <p className="truncate text-body font-medium text-foreground/90">
                      {client}
                    </p>
                  </div>
                  {/* shrink-0: the grand total is the reason this list exists —
                      it must never be the thing that gets clipped. */}
                  <p className="numeric shrink-0 text-copy font-semibold">
                    {inr(Number(r.grandTotal))}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-detail text-muted-foreground">
                  <StatusPill {...statusMeta(r.status)} size="xs" />
                  {r.supersededById && <StatusPill label="Superseded" hue="amber" size="xs" />}
                  {r.occasion && <span className="truncate">{r.occasion}</span>}
                  {r.eventDate && (
                    <span className="numeric">
                      {new Date(r.eventDate).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </span>
                  )}
                  {r.guestCount ? (
                    <span className="numeric">{r.guestCount} guests</span>
                  ) : null}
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
            <TableHead>Quote #</TableHead>
            <TableHead>Client</TableHead>
            <TableHead>Occasion</TableHead>
            <TableHead>Event date</TableHead>
            <TableHead className="text-right">Guests</TableHead>
            <TableHead className="text-right">Grand total</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const client =
              r.clientName ||
              [r.contact?.firstName, r.contact?.lastName].filter(Boolean).join(" ") ||
              "—";
            return (
              <TableRow key={r.id} className="cursor-pointer transition-colors hover:bg-muted/50">
                <TableCell className="numeric font-medium">
                  <Link href={`/quotations/${r.id}`} className="hover:underline">
                    {r.quoteNumber}
                  </Link>
                </TableCell>
                <TableCell className="font-medium">{client}</TableCell>
                <TableCell className="text-body text-muted-foreground">{r.occasion || "—"}</TableCell>
                <TableCell className="numeric text-body text-muted-foreground">
                  {r.eventDate
                    ? new Date(r.eventDate).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })
                    : "—"}
                </TableCell>
                <TableCell className="numeric text-right text-muted-foreground">{r.guestCount || "—"}</TableCell>
                <TableCell className="numeric text-right font-semibold">
                  {inr(Number(r.grandTotal))}
                </TableCell>
                <TableCell>
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <StatusPill {...statusMeta(r.status)} />
                    {r.supersededById && <StatusPill label="Superseded" hue="amber" />}
                    {(r.revisionCount ?? 0) > 0 && (
                      <span className="text-meta text-muted-foreground">
                        edited <span className="numeric">{r.revisionCount}</span>×
                      </span>
                    )}
                  </span>
                </TableCell>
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
