"use client";

import * as React from "react";
import Link from "next/link";
import { FileText, FileSignature } from "lucide-react";

import { StatusPill, type Hue } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { formatDate } from "@/lib/utils";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { LOOK_TOOL } from "@/lib/ui/workspace-look";
import { ListBody, ListCard, ListFooter, ListSearch, ListToolbar } from "@/components/ui/list-card";

// ============================================================
// Offer statuses → hue (mirrors RecOfferStatus).
// ============================================================
type OfferStatus = "DRAFT" | "SENT" | "ACCEPTED" | "DECLINED" | "WITHDRAWN";

const STATUS_HUE: Record<OfferStatus, Hue> = {
  DRAFT: "slate",
  SENT: "blue",
  ACCEPTED: "emerald",
  DECLINED: "rose",
  WITHDRAWN: "amber",
};

const STATUS_LABEL: Record<OfferStatus, string> = {
  DRAFT: "Draft",
  SENT: "Sent",
  ACCEPTED: "Accepted",
  DECLINED: "Declined",
  WITHDRAWN: "Withdrawn",
};

interface OfferRow {
  id: string;
  candidateId: string;
  candidateName: string;
  candidateEmail: string | null;
  jobOpeningId: string | null;
  jobTitle: string | null;
  ctc: number;
  joiningDate: string | null;
  status: string;
  createdAt: string;
}

// en-IN INR (whole rupees — annual CTC).
const inrFmt = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

export function OffersTable({ offers }: { offers: OfferRow[] }) {
  const [query, setQuery] = useRememberedState("offers-table:search", "");

  const visible = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return offers;
    return offers.filter(
      (o) =>
        o.candidateName.toLowerCase().includes(q) ||
        (o.jobTitle ?? "").toLowerCase().includes(q)
    );
  }, [offers, query]);

  return (
    <ListCard>
      <ListToolbar>
        <ListSearch value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by candidate or role" aria-label="Search offers by candidate or role" />
      </ListToolbar>

      <ListBody>
        {visible.length === 0 ? (
          <EmptyState
            icon={<FileSignature className="size-5" />}
            title={offers.length === 0 ? "No offers yet" : "No matching offers"}
            description={
              offers.length === 0
                ? "Offers created for candidates will appear here, ready to print as letters."
                : "Try clearing your search."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Candidate</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="text-right">CTC (annual)</TableHead>
                  <TableHead>Joining date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Letter</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((o) => {
                  const status = (STATUS_LABEL[o.status as OfferStatus]
                    ? (o.status as OfferStatus)
                    : "DRAFT") as OfferStatus;
                  return (
                    <TableRow key={o.id} className="transition-premium hover:bg-muted/40">
                      <TableCell>
                        <div className="min-w-0 leading-tight">
                          <span className="block truncate text-body font-medium text-foreground">
                            {o.candidateName}
                          </span>
                          {o.candidateEmail && (
                            <span className="block truncate text-meta text-muted-foreground">
                              {o.candidateEmail}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-body text-foreground/80">
                        {o.jobTitle || "—"}
                      </TableCell>
                      <TableCell className="text-right text-body tabular-nums text-foreground">
                        {inrFmt.format(Math.round(o.ctc))}
                      </TableCell>
                      <TableCell className="text-body text-foreground/80">
                        {o.joiningDate ? formatDate(o.joiningDate) : "—"}
                      </TableCell>
                      <TableCell>
                        <StatusPill
                          label={STATUS_LABEL[status]}
                          hue={STATUS_HUE[status]}
                          size="sm"
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <Link href={`/recruitment/offers/${o.id}/letter`} className={LOOK_TOOL}>
                          <FileText className="size-4 text-primary" aria-hidden /> View letter
                        </Link>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </ListBody>
      {visible.length > 0 && (
        <ListFooter>
          {visible.length === offers.length
            ? `${offers.length.toLocaleString("en-IN")} offer${offers.length === 1 ? "" : "s"}`
            : `${visible.length.toLocaleString("en-IN")} of ${offers.length.toLocaleString("en-IN")} offers`}
        </ListFooter>
      )}
    </ListCard>
  );
}
