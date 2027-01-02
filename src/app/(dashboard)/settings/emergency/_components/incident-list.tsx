"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Badge } from "@/components/ui/badge";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/shared/status-badge";
import { resolveIncident } from "@/actions/emergency.actions";
import { INDIA_TZ } from "@/lib/india-time";
import {
  EMERGENCY_TYPE_LABELS,
  EMERGENCY_SEVERITY_COLORS,
  EMERGENCY_STATUS_COLORS,
} from "@/lib/constants";

// ============================================================
// Types
// ============================================================

interface ProtocolRef {
  id: string;
  name: string;
  type: string;
}

interface IncidentData {
  id: string;
  bookingId: string | null;
  protocolId: string | null;
  protocol: ProtocolRef | null;
  type: string;
  description: string;
  severity: string;
  status: string;
  resolvedAt: string | null;
  notes: string | null;
  reportedById: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ProtocolData {
  id: string;
  name: string;
  type: string;
}

interface IncidentListProps {
  incidents: IncidentData[];
  protocols: ProtocolData[];
}

// ============================================================
// IncidentList Component
// ============================================================

export function IncidentList({ incidents, protocols }: IncidentListProps) {
  const router = useRouter();
  const [filterStatus, setFilterStatus] = React.useState<string>("all");
  const [filterSeverity, setFilterSeverity] = React.useState<string>("all");
  const [resolveId, setResolveId] = React.useState<string | null>(null);
  const [resolveNotes, setResolveNotes] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  void protocols; // available for future filtering

  const filtered = React.useMemo(() => {
    return incidents.filter((inc) => {
      if (filterStatus !== "all" && inc.status !== filterStatus) return false;
      if (filterSeverity !== "all" && inc.severity !== filterSeverity) return false;
      return true;
    });
  }, [incidents, filterStatus, filterSeverity]);

  async function handleResolve() {
    if (!resolveId) return;
    setSubmitting(true);
    try {
      const result = await resolveIncident(resolveId, { notes: resolveNotes || undefined });
      if (result.success) {
        toast.success("Incident resolved successfully");
        setResolveId(null);
        setResolveNotes("");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to resolve incident");
    } finally {
      setSubmitting(false);
    }
  }

  function formatDate(dateStr: string) {
    return new Date(dateStr).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: INDIA_TZ,
    });
  }

  const severityOrder: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

  const sortedFiltered = React.useMemo(() => {
    return [...filtered].sort((a, b) => {
      const statusOrder: Record<string, number> = { OPEN: 0, RESPONDING: 1, RESOLVED: 2 };
      const sa = statusOrder[a.status] ?? 3;
      const sb = statusOrder[b.status] ?? 3;
      if (sa !== sb) return sa - sb;
      const sevA = severityOrder[a.severity] ?? 3;
      const sevB = severityOrder[b.severity] ?? 3;
      if (sevA !== sevB) return sevA - sevB;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [filtered]);

  return (
    <>
      <SectionCard
        title="Emergency incidents"
        description={
          incidents.length > 0
            ? `${sortedFiltered.length} of ${incidents.length} shown`
            : undefined
        }
        flush
        action={
          <>
            <Select value={filterStatus} onValueChange={setFilterStatus}>
              <SelectTrigger className="w-[calc(50%-4px)] sm:w-[140px]" aria-label="Status">
                <SelectValue placeholder="All statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="OPEN">Open</SelectItem>
                <SelectItem value="RESPONDING">Responding</SelectItem>
                <SelectItem value="RESOLVED">Resolved</SelectItem>
              </SelectContent>
            </Select>
            <Select value={filterSeverity} onValueChange={setFilterSeverity}>
              <SelectTrigger className="w-[calc(50%-4px)] sm:w-[130px]" aria-label="Severity">
                <SelectValue placeholder="All severity" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All severity</SelectItem>
                <SelectItem value="HIGH">High</SelectItem>
                <SelectItem value="MEDIUM">Medium</SelectItem>
                <SelectItem value="LOW">Low</SelectItem>
              </SelectContent>
            </Select>
          </>
        }
      >
        {sortedFiltered.length === 0 ? (
          <div className="border-t border-[color:var(--look-rule,var(--border))]">
            <EmptyState
              icon={<CheckCircleIcon />}
              tone="success"
              title={incidents.length === 0 ? "No incidents recorded" : "No incidents match these filters"}
              description={
                incidents.length === 0
                  ? "All clear. An incident appears here when one is reported, so it can be followed up and resolved."
                  : "Choose All statuses and All severity to see every incident."
              }
            />
          </div>
        ) : (
          <ul className="border-t border-[color:var(--look-rule,var(--border))]">
            {sortedFiltered.map((incident) => (
              <li
                key={incident.id}
                className="flex items-start gap-[11px] border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 first:border-t-0 sm:px-[22px]"
              >
                <IconTile
                  tone={
                    incident.status === "OPEN"
                      ? "red"
                      : incident.status === "RESPONDING"
                        ? "gold"
                        : incident.status === "RESOLVED"
                          ? "teal"
                          : "grey"
                  }
                >
                  {incident.status === "OPEN" && <AlertTriangleIcon />}
                  {incident.status === "RESPONDING" && <ClockIcon />}
                  {incident.status === "RESOLVED" && <CheckCircleIcon />}
                </IconTile>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                    <div className="min-w-0">
                      <span className={cn(LOOK_ROW_NAME, "break-words")}>
                        {EMERGENCY_TYPE_LABELS[incident.type] ?? incident.type} Incident
                      </span>
                      <p className={LOOK_ROW_SUB}>
                        Reported {formatDate(incident.createdAt)}
                        {incident.protocol && (
                          <> &middot; Protocol: {incident.protocol.name}</>
                        )}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <StatusBadge
                        status={incident.severity}
                        colorMap={EMERGENCY_SEVERITY_COLORS}
                      />
                      <StatusBadge
                        status={incident.status}
                        colorMap={EMERGENCY_STATUS_COLORS}
                      />
                    </div>
                  </div>

                  <p className="text-[13px] leading-relaxed text-muted-foreground">
                    {incident.description}
                  </p>

                  {incident.notes && (
                    <div className="rounded-[9px] bg-muted p-2.5">
                      <p className="text-xs font-medium text-muted-foreground">Resolution notes</p>
                      <p className="text-xs text-muted-foreground">
                        {incident.notes}
                      </p>
                    </div>
                  )}

                  {incident.resolvedAt && (
                    <p className="text-muted-foreground text-xs">
                      Resolved: {formatDate(incident.resolvedAt)}
                    </p>
                  )}

                  {incident.bookingId && (
                    <Badge variant="grey">
                      Booking: {incident.bookingId.slice(0, 8)}...
                    </Badge>
                  )}

                  {incident.status !== "RESOLVED" && (
                    <div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="max-sm:h-10"
                        onClick={() => {
                          setResolveId(incident.id);
                          setResolveNotes("");
                        }}
                      >
                        <CheckCircleIcon className="mr-1 size-3" />
                        Resolve incident
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {/* Resolve Incident Dialog */}
      <Dialog open={!!resolveId} onOpenChange={() => setResolveId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Resolve incident</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Add optional resolution notes before marking this incident as resolved.
            </p>
            <Textarea
              placeholder="Resolution notes (optional)..."
              value={resolveNotes}
              onChange={(e) => setResolveNotes(e.target.value)}
              rows={4}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResolveId(null)}>
              Cancel
            </Button>
            <Button onClick={handleResolve} disabled={submitting}>
              {submitting ? "Resolving..." : "Resolve"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
