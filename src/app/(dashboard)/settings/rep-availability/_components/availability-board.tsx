"use client";

import * as React from "react";
import { Loader2Icon, UsersIcon } from "lucide-react";
import { toast } from "sonner";

import {
  setMyAvailability,
  setRepAvailabilityForUser,
  type TeamAvailabilityRow,
} from "@/actions/rep-availability.actions";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, SectionCard } from "@/components/ui/list-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  LOOK_ROW_NAME, LOOK_ROW_SUB, LOOK_SWITCH, LOOK_SWITCH_ITEM, LOOK_SWITCH_ON,
} from "@/lib/ui/workspace-look";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type Status = "ONLINE" | "BUSY" | "AWAY" | "OFFLINE";

const STATUSES: Status[] = ["ONLINE", "BUSY", "AWAY", "OFFLINE"];

// The design's pastel status badge: green for online, gold for busy.
const STATUS_TONE: Record<Status, "teal" | "gold" | "blue" | "grey"> = {
  ONLINE: "teal",
  BUSY: "gold",
  AWAY: "blue",
  OFFLINE: "grey",
};

const label = (s: Status) => s.charAt(0) + s.slice(1).toLowerCase();

interface AvailabilityBoardProps {
  rows: TeamAvailabilityRow[];
  myStatus: string;
}

export function AvailabilityBoard({ rows, myStatus }: AvailabilityBoardProps) {
  const [selfStatus, setSelfStatus] = React.useState<Status>(
    (STATUSES.includes(myStatus as Status) ? myStatus : "OFFLINE") as Status
  );
  const [savingSelf, setSavingSelf] = React.useState(false);
  const [pendingUser, setPendingUser] = React.useState<string | null>(null);

  async function onSelfStatus(next: Status) {
    setSelfStatus(next);
    setSavingSelf(true);
    try {
      const res = await setMyAvailability(next);
      if (res.success) {
        toast.success(`You're now ${next.toLowerCase()}`);
      } else {
        toast.error(res.error || "Couldn't update your status");
      }
    } finally {
      setSavingSelf(false);
    }
  }

  async function onRepStatus(userId: string, next: Status) {
    setPendingUser(userId);
    try {
      const res = await setRepAvailabilityForUser(userId, { status: next });
      if (res.success) {
        toast.success("Rep status updated");
      } else {
        toast.error(res.error || "Couldn't update rep status");
      }
    } finally {
      setPendingUser(null);
    }
  }

  const cap = (row: TeamAvailabilityRow) =>
    row.capacityLimit > 0
      ? Math.min(100, Math.round((row.openLeadCount / row.capacityLimit) * 100))
      : 0;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,0.6fr)] lg:gap-5">
      {/* Self status: first on a phone (it is the one thing a rep changes here), at the right on a laptop */}
      <SectionCard title="My routing status" className="lg:order-2">
        <div role="group" aria-label="My routing status" className={cn(LOOK_SWITCH, "flex w-full")}>
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={selfStatus === s}
              disabled={savingSelf}
              onClick={() => onSelfStatus(s)}
              className={cn(LOOK_SWITCH_ITEM, "flex-1 disabled:cursor-wait", selfStatus === s && LOOK_SWITCH_ON)}
            >
              {savingSelf && selfStatus === s ? (
                <Loader2Icon aria-hidden className="size-3.5 animate-spin" />
              ) : null}
              {label(s)}
            </button>
          ))}
        </div>
        <p className="mt-[15px] text-[14px] leading-relaxed text-foreground" aria-live="polite">
          {/* Same rule as the router (src/lib/routing/smart-router.ts): Online first, Busy still eligible, Away and Offline left out. */}
          {selfStatus === "ONLINE"
            ? "You can receive new enquiries."
            : selfStatus === "BUSY"
              ? "You can still receive new enquiries, but reps who are Online come first."
              : // Only smart routing skips these two: the least-busy fallback
                // (pickLeastBusySalesRep) and assignment rules can still pick the rep.
                `You are ${label(selfStatus).toLowerCase()}, so smart routing skips you. Other assignment rules can still give you a lead.`}
        </p>
        <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">
          Set yourself Online to receive smart-routed inbound enquiries. Your choice is saved as soon as you pick it.
        </p>
      </SectionCard>

      {/* Team board */}
      <SectionCard title="Team availability" flush className="lg:order-1">
        {rows.length === 0 ? (
          <EmptyState
            icon={<UsersIcon />}
            title="No reps have set their availability yet"
            description="A rep shows here after they pick a status for the first time. Pick yours under My routing status."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rep</TableHead>
                <TableHead>Event skills</TableHead>
                <TableHead>Open</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Set status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const status = (
                  STATUSES.includes(row.status as Status) ? row.status : "OFFLINE"
                ) as Status;
                const name = row.user?.name || row.user?.email || "Unknown rep";
                return (
                  <TableRow key={row.userId}>
                    <TableCell>
                      <span className="flex min-w-0 items-center gap-[11px]">
                        <Face name={name} />
                        <span className="min-w-0 max-w-[220px]">
                          <span className={cn(LOOK_ROW_NAME, "truncate")}>{name}</span>
                          <span className={cn(LOOK_ROW_SUB, "truncate")}>
                            {row.languages.length > 0 ? row.languages.join(", ") : "No languages set"}
                          </span>
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {row.eventTypeSkills.length === 0 ? (
                        <span className="text-muted-foreground">No event-type skills</span>
                      ) : (
                        row.eventTypeSkills.join(", ")
                      )}
                    </TableCell>
                    <TableCell>
                      <span className="block tabular-nums">
                        <b>{row.openLeadCount}</b>
                        <span className="text-muted-foreground"> of {row.capacityLimit}</span>
                      </span>
                      {/* Load bar */}
                      <span className="mt-1.5 block h-1.5 w-20 overflow-hidden rounded-full bg-muted" aria-hidden>
                        <span className="block h-full rounded-full bg-primary" style={{ width: `${cap(row)}%` }} />
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_TONE[status]} dot>{label(status)}</Badge>
                    </TableCell>
                    {/* Admin override */}
                    <TableCell>
                      <span className="flex items-center gap-2">
                        <Select
                          value={status}
                          onValueChange={(v) => onRepStatus(row.userId, v as Status)}
                          disabled={pendingUser === row.userId}
                        >
                          <SelectTrigger className="w-[124px]" aria-label={`Set status for ${name}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {STATUSES.map((s) => (
                              <SelectItem key={s} value={s}>
                                {label(s)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {pendingUser === row.userId ? (
                          <Loader2Icon className="h-4 w-4 animate-spin text-muted-foreground" />
                        ) : null}
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </SectionCard>
    </div>
  );
}
