"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { istWallClock } from "@/lib/india-time";
import { toast } from "sonner";
import { BadgeCheckIcon, SendIcon, Building2Icon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, ListBody, ListCard, ListSearch, ListTab, ListTabs, ListToolbar } from "@/components/ui/list-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusBadge } from "@/components/shared/status-badge";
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
import { enrollAccountReengage } from "@/actions/corporate-account.actions";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { CORPORATE_TIER_COLORS } from "./tier-colors";

// ============================================================
// Types
// ============================================================

export interface AccountRow {
  id: string;
  accountName: string;
  tier: string;
  lastEventDate: string | null;
  nextReengageAt: string | null;
  pastEventCount: number;
  upcomingEventCount: number;
  lifetimeRevenue: number;
  lockedPricePerPlate: number | null;
  committedEventsPerYear: number;
  ownerName: string | null;
  isDue: boolean;
  hasCommitment: boolean;
  contact: {
    id: string;
    firstName: string;
    lastName: string;
    company: string | null;
  } | null;
}

interface AccountWorklistProps {
  rows: AccountRow[];
}

const TIERS = ["ALL", "PROSPECT", "ACTIVE", "KEY", "DORMANT", "CHURNED"] as const;

function inr(n: number) {
  return `₹${n.toLocaleString("en-IN")}`;
}

// ============================================================
// Component
// ============================================================

export function AccountWorklist({ rows }: AccountWorklistProps) {
  const router = useRouter();
  const [search, setSearch] = useRememberedState("account-worklist:search", "");
  const [tier, setTier] = useRememberedState<string>("account-worklist:tier", "ALL", {
    accept: (v) => (TIERS as readonly string[]).includes(v),
  });
  const [dueOnly, setDueOnly] = useRememberedState("account-worklist:due-only", false);
  const [enrolling, setEnrolling] = React.useState<string | null>(null);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (tier !== "ALL" && r.tier !== tier) return false;
      if (dueOnly && !r.isDue) return false;
      if (q) {
        const hay = [
          r.accountName,
          r.contact?.company ?? "",
          r.contact?.firstName ?? "",
          r.contact?.lastName ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, search, tier, dueOnly]);

  async function handleEnroll(id: string) {
    setEnrolling(id);
    try {
      const res = await enrollAccountReengage(id);
      if (res.success) {
        toast.success(
          res.data.alreadyEnrolled
            ? "Account already enrolled in the re-engage cadence"
            : "Account enrolled in the re-engage cadence"
        );
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } finally {
      setEnrolling(null);
    }
  }

  const dueCount = React.useMemo(() => rows.filter((r) => r.isDue).length, [rows]);

  return (
    <ListCard>
      {/* All / Due: the same switch the "Due to re-engage" button was. */}
      <ListTabs label="Corporate accounts by re-engagement">
        <ListTab active={!dueOnly} count={rows.length} onClick={() => setDueOnly(false)}>
          All
        </ListTab>
        <ListTab active={dueOnly} count={dueCount} onClick={() => setDueOnly(true)}>
          Due to re-engage
        </ListTab>
      </ListTabs>
      <ListToolbar
        end={
          <Select value={tier} onValueChange={setTier}>
            <SelectTrigger className="w-[160px]" aria-label="Tier">
              <SelectValue placeholder="Tier" />
            </SelectTrigger>
            <SelectContent>
              {TIERS.map((t) => (
                <SelectItem key={t} value={t}>
                  {t === "ALL" ? "All tiers" : t.charAt(0) + t.slice(1).toLowerCase()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      >
        <ListSearch
          placeholder="Search account or company"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </ListToolbar>

      <ListBody>
        {filtered.length === 0 ? (
          <EmptyState
            icon={<Building2Icon />}
            title={rows.length === 0 ? "No corporate accounts yet" : "No account matches these filters"}
            description={
              rows.length === 0
                ? "Each account shows here with its tier, lifetime value and next re-engagement date."
                : "Clear the search, pick All tiers, or switch back to All."
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Company</TableHead>
                <TableHead>Tier</TableHead>
                <TableHead className="text-right">Lifetime</TableHead>
                <TableHead className="text-center">Past</TableHead>
                <TableHead className="text-center">Upcoming</TableHead>
                <TableHead>Last event</TableHead>
                <TableHead>Re-engage</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead className="text-right">Actions</TableHead>
                <TableHead className="w-[34px]">
                  <span className="sr-only">Open</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <RowTitle
                      lead={<Face name={r.accountName} seed={r.id} />}
                      href={`/accounts/${r.id}`}
                      sub={
                        <span className="inline-flex items-center gap-1.5">
                          {r.contact ? `${r.contact.firstName} ${r.contact.lastName}` : "—"}
                          {r.hasCommitment && (
                            <span className="inline-flex items-center gap-0.5 text-[#166650] dark:text-[#8fdcc3]">
                              <BadgeCheckIcon className="size-3" aria-hidden />
                              {r.committedEventsPerYear > 0 ? `${r.committedEventsPerYear}/yr` : "locked"}
                            </span>
                          )}
                        </span>
                      }
                    >
                      {r.accountName}
                    </RowTitle>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={r.tier} colorMap={CORPORATE_TIER_COLORS} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <b>{inr(r.lifetimeRevenue)}</b>
                  </TableCell>
                  <TableCell className="text-center tabular-nums">{r.pastEventCount}</TableCell>
                  <TableCell className="text-center tabular-nums">{r.upcomingEventCount}</TableCell>
                  <TableCell>
                    {r.lastEventDate ? format(istWallClock(r.lastEventDate), "dd MMM yyyy") : "—"}
                  </TableCell>
                  <TableCell>
                    {r.isDue ? (
                      <Badge variant="gold" dot>
                        Due
                      </Badge>
                    ) : r.nextReengageAt ? (
                      format(istWallClock(r.nextReengageAt), "dd MMM")
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>{r.ownerName ?? "—"}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      disabled={enrolling === r.id || r.tier === "CHURNED"}
                      onClick={() => handleEnroll(r.id)}
                    >
                      <SendIcon className="size-3.5" />
                      {enrolling === r.id ? "Enrolling…" : "Re-engage"}
                    </Button>
                  </TableCell>
                  <TableRowChevron href={`/accounts/${r.id}`} label={`Open ${r.accountName}`} />
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </ListBody>
    </ListCard>
  );
}
