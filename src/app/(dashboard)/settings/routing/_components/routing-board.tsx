"use client";

import * as React from "react";
import {
  Loader2,
  Save,
  Users,
  History,
  Gauge,
} from "lucide-react";
import { toast } from "sonner";

import {
  getTeamAvailability,
  getRoutingDecisions,
  setRepAvailabilityForUser,
  type TeamAvailabilityRow,
  type RoutingDecisionData,
} from "@/actions/rep-availability.actions";
import { Badge } from "@/components/ui/badge";
import { Face } from "@/components/ui/list-card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INDIA_TZ } from "@/lib/india-time";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type Status = "ONLINE" | "BUSY" | "AWAY" | "OFFLINE";

const STATUS_TONE: Record<string, "teal" | "gold" | "grey"> = {
  ONLINE: "teal",
  BUSY: "gold",
  AWAY: "grey",
  OFFLINE: "grey",
};

const STATUS_WORD: Record<string, string> = {
  ONLINE: "Online",
  BUSY: "Busy",
  AWAY: "Away",
  OFFLINE: "Offline",
};

const STATUSES: Status[] = ["ONLINE", "BUSY", "AWAY", "OFFLINE"];

interface RoutingBoardProps {
  initialTeam: TeamAvailabilityRow[];
  initialDecisions: RoutingDecisionData[];
  teamError: string | null;
}

export function RoutingBoard({
  initialTeam,
  initialDecisions,
  teamError,
}: RoutingBoardProps) {
  const [team, setTeam] = React.useState<TeamAvailabilityRow[]>(initialTeam);
  const [decisions] =
    React.useState<RoutingDecisionData[]>(initialDecisions);
  const [savingId, setSavingId] = React.useState<string | null>(null);

  // Per-row draft edits (status / capacity / skills / languages).
  const [draft, setDraft] = React.useState<
    Record<
      string,
      {
        status: Status;
        capacityLimit: number;
        eventTypeSkills: string;
        languages: string;
      }
    >
  >(() => {
    const init: RoutingBoardProps["initialTeam"] = initialTeam;
    const d: Record<
      string,
      { status: Status; capacityLimit: number; eventTypeSkills: string; languages: string }
    > = {};
    for (const r of init) {
      d[r.userId] = {
        status: r.status as Status,
        capacityLimit: r.capacityLimit,
        eventTypeSkills: r.eventTypeSkills.join(", "),
        languages: r.languages.join(", "),
      };
    }
    return d;
  });

  const refresh = React.useCallback(async () => {
    const res = await getTeamAvailability();
    if (res.success) {
      setTeam(res.data);
      setDraft((prev) => {
        const next = { ...prev };
        for (const r of res.data) {
          next[r.userId] = {
            status: r.status as Status,
            capacityLimit: r.capacityLimit,
            eventTypeSkills: r.eventTypeSkills.join(", "),
            languages: r.languages.join(", "),
          };
        }
        return next;
      });
    }
  }, []);

  function parseList(csv: string): string[] {
    return csv
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  async function save(userId: string) {
    const d = draft[userId];
    if (!d) return;
    const cap = Number(d.capacityLimit);
    if (!Number.isInteger(cap) || cap < 1 || cap > 500) {
      toast.error("Capacity must be between 1 and 500");
      return;
    }
    setSavingId(userId);
    const res = await setRepAvailabilityForUser(userId, {
      status: d.status,
      capacityLimit: cap,
      eventTypeSkills: parseList(d.eventTypeSkills),
      languages: parseList(d.languages),
    });
    setSavingId(null);
    if (!res.success) {
      toast.error(res.error || "Failed to save");
      return;
    }
    toast.success("Rep routing settings updated");
    await refresh();
  }

  function setField(
    userId: string,
    field: "status" | "capacityLimit" | "eventTypeSkills" | "languages",
    value: string | number
  ) {
    setDraft((prev) => ({
      ...prev,
      [userId]: { ...prev[userId], [field]: value },
    }));
  }

  const onlineCount = team.filter(
    (r) => r.status === "ONLINE" || r.status === "BUSY"
  ).length;

  return (
    <div className="space-y-6">
      {teamError && (
        <div className="rounded-[13px] border border-border bg-card shadow-[0_3px_5px_-3px_#4e35430b,0_1px_2px_#30212d04] sm:rounded-[15px] px-5 py-4 text-sm text-muted-foreground">
          {teamError === "Insufficient permissions"
            ? "You need the leads:assign permission to view the team availability board."
            : teamError}
        </div>
      )}

      {/* Team availability board */}
      <section className="rounded-[13px] border border-border bg-card shadow-[0_3px_5px_-3px_#4e35430b,0_1px_2px_#30212d04] sm:rounded-[15px]">
        <div className="flex items-start justify-between gap-3 border-b border-[color:var(--look-rule,var(--border))] px-[15px] py-4 sm:px-[22px]">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-[16px] font-[675] leading-[1.3] tracking-[-0.03em] text-foreground sm:text-[17px]">
              <Users className="size-4 text-muted-foreground" />
              Team availability
            </h3>
            <p className="mt-1 text-body text-muted-foreground">
              Each rep&apos;s status, capacity and skills — the inputs SMART
              routing weighs when picking an owner.
            </p>
          </div>
          <Badge variant={onlineCount > 0 ? "teal" : "grey"} dot className="shrink-0">
            {onlineCount} active
          </Badge>
        </div>
        <div>
          {team.length === 0 && !teamError && (
            <EmptyState
              icon={<Users />}
              title="No routing profiles yet"
              description="Reps show up here the moment they set their availability from the top-bar chip. Until then, SMART rules fall back to round-robin."
            />
          )}

          {team.map((rep) => {
            const d = draft[rep.userId];
            const loadPct =
              rep.capacityLimit > 0
                ? Math.min(100, Math.round((rep.openLeadCount / rep.capacityLimit) * 100))
                : 0;
            return (
              <div
                key={rep.userId}
                className="border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 first:border-t-0 sm:px-[22px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-[11px]">
                    <Face name={rep.user?.name || rep.user?.email || rep.userId} seed={rep.userId} />
                    <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[13.7px] font-[620] tracking-[-0.012em] text-foreground">
                        {rep.user?.name || rep.user?.email || rep.userId}
                      </span>
                      <Badge variant={STATUS_TONE[rep.status] ?? "grey"} dot>
                        {STATUS_WORD[rep.status] ?? rep.status}
                      </Badge>
                      {rep.user?.role && <Badge variant="grey">{rep.user.role}</Badge>}
                    </div>
                    <p className="mt-[3px] text-xs text-muted-foreground">
                      <Gauge className="mr-1 inline size-3" />
                      <span className="numeric">
                        {rep.openLeadCount}/{rep.capacityLimit}
                      </span>{" "}
                      open leads · <span className="numeric">{loadPct}%</span>{" "}
                      load
                      {rep.lastSeenAt && (
                        <>
                          {" "}
                          · last seen{" "}
                          {new Date(rep.lastSeenAt).toLocaleString("en-IN", {
                            dateStyle: "medium",
                            timeStyle: "short",
                            timeZone: INDIA_TZ,
                          })}
                        </>
                      )}
                    </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="max-sm:h-10"
                    onClick={() => save(rep.userId)}
                    disabled={savingId === rep.userId}
                  >
                    {savingId === rep.userId ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Save className="size-3.5" />
                    )}
                    Save
                  </Button>
                </div>

                {d && (
                  <div className="mt-3.5 grid gap-3 sm:grid-cols-2 sm:pl-[45px] lg:grid-cols-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Status</Label>
                      <Select
                        value={d.status}
                        onValueChange={(v) =>
                          setField(rep.userId, "status", v as Status)
                        }
                      >
                        <SelectTrigger className="h-10 w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {STATUSES.map((s) => (
                            <SelectItem key={s} value={s}>
                              {s}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Capacity limit</Label>
                      <Input
                        type="number"
                        min={1}
                        max={500}
                        value={d.capacityLimit}
                        onChange={(e) =>
                          setField(
                            rep.userId,
                            "capacityLimit",
                            Number(e.target.value)
                          )
                        }
                        className="h-10"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Event-type skills</Label>
                      <Input
                        value={d.eventTypeSkills}
                        placeholder="WEDDING, CORPORATE"
                        onChange={(e) =>
                          setField(
                            rep.userId,
                            "eventTypeSkills",
                            e.target.value
                          )
                        }
                        className="h-10"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Languages</Label>
                      <Input
                        value={d.languages}
                        placeholder="en, hi, te"
                        onChange={(e) =>
                          setField(rep.userId, "languages", e.target.value)
                        }
                        className="h-10"
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Routing decision audit feed */}
      <section className="rounded-[13px] border border-border bg-card shadow-[0_3px_5px_-3px_#4e35430b,0_1px_2px_#30212d04] sm:rounded-[15px]">
        <div className="border-b border-[color:var(--look-rule,var(--border))] px-[15px] py-4 sm:px-[22px]">
          <h3 className="flex items-center gap-2 text-[16px] font-[675] leading-[1.3] tracking-[-0.03em] text-foreground sm:text-[17px]">
            <History className="size-4 text-muted-foreground" />
            Routing decisions
          </h3>
          <p className="mt-1 text-body text-muted-foreground">
            An audit trail of who each lead went to and why.
          </p>
        </div>
        {decisions.length === 0 ? (
          <EmptyState
            icon={<History />}
            title="No routing decisions yet"
            description="Once a SMART assignment rule routes its first lead, every decision it makes is logged here with the reasoning."
          />
        ) : (
          <div>
            {decisions.map((dec) => (
              <div
                key={dec.id}
                className="flex flex-wrap items-center gap-2 border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-3.5 text-xs first:border-t-0 sm:px-[22px]"
              >
                <Badge variant={dec.method === "SMART" ? "purple" : "grey"}>{dec.method}</Badge>
                <span className="text-body font-medium">
                  {dec.assignedTo?.name ||
                    dec.assignedTo?.email ||
                    (dec.assignedToId ? dec.assignedToId : "Unassigned")}
                </span>
                <span className="text-muted-foreground">
                  load <span className="numeric">{dec.repLoadAtDecision}</span>
                </span>
                {dec.matchedEventType && (
                  <Badge variant="teal" dot>event match</Badge>
                )}
                {dec.matchedLanguage && (
                  <Badge variant="blue" dot>language match</Badge>
                )}
                <span className="numeric ml-auto text-muted-foreground">
                  {new Date(dec.createdAt).toLocaleString("en-IN", {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: INDIA_TZ,
                  })}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
