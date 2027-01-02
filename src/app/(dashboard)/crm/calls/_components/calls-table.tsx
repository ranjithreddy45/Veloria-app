"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { format } from "date-fns";
import { istWallClock } from "@/lib/india-time";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Phone, PhoneIncoming, PhoneOutgoing, SearchX, Trash2 } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, ListBody, ListCard, ListPager, ListTab, ListTabs, ListToolbar, listRange } from "@/components/ui/list-card";
import { RowTitle } from "@/components/ui/table";
import { deleteCallLog } from "@/actions/call.actions";
import { toast } from "sonner";
import { CALL_DISPOSITION_LABELS } from "@/lib/constants";
import { CallInsightsDialog } from "@/components/crm/call-insights-dialog";

// The six outcomes of a call: the tab, the badge words and the badge colour.
const OUTCOMES: { value: string; label: string; tone: "teal" | "grey" | "gold" | "blue" | "red" | "purple" }[] = [
  { value: "COMPLETED", label: "Completed", tone: "teal" },
  { value: "NO_ANSWER", label: "No answer", tone: "grey" },
  { value: "BUSY", label: "Busy", tone: "gold" },
  { value: "VOICEMAIL", label: "Voicemail", tone: "blue" },
  { value: "WRONG_NUMBER", label: "Wrong number", tone: "red" },
  { value: "CALLBACK_REQUESTED", label: "Callback requested", tone: "purple" },
];
const OUTCOME_BY_VALUE = new Map(OUTCOMES.map((o) => [o.value, o]));

interface CallLogItem {
  id: string;
  disposition: string;
  durationSeconds: number;
  recordingUrl: string | null;
  externalCallId: string | null;
  notes: string | null;
  tags: string[];
  followUpDate: string | null;
  createdAt: string;
  communication: {
    direction: string;
    bookingId: string | null;
    content?: string | null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    metadata?: any;
  };
  contact: {
    id: string;
    firstName: string;
    lastName: string;
    phone: string | null;
    email: string | null;
  };
  agent: {
    id: string;
    name: string | null;
    email: string;
  };
}

interface CallsTableProps {
  data: CallLogItem[];
  total: number;
  page: number;
  limit: number;
  /**
   * How many calls there are of each outcome, and in all: the numbers beside
   * the tabs. They count every call, so they are shown only while no other
   * filter (direction, agent) narrows the list.
   */
  outcomeCounts?: { disposition: string; count: number }[];
  allCount?: number;
}

export function CallsTable({ data, total, page, limit, outcomeCounts, allCount }: CallsTableProps) {
  const router = useRouter();
  const totalPages = Math.ceil(total / limit);

  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    if (mins === 0) return `${secs}s`;
    return `${mins}m ${secs}s`;
  };

  const handleDelete = async (id: string) => {
    const result = await deleteCallLog(id);
    if (result.success) {
      toast.success("Call log deleted");
    } else {
      toast.error(result.error || "Failed to delete");
    }
  };

  // The dropdowns show the filter that is in the address. They used to be
  // uncontrolled, so a filtered list reopened with both reading "Direction" /
  // "Disposition" as if nothing were applied.
  const urlParams = useSearchParams();
  const direction = urlParams?.get("direction") || "all";
  const disposition = urlParams?.get("disposition") || "all";

  const handleFilterChange = (key: string, value: string) => {
    const params = new URLSearchParams(window.location.search);
    if (value && value !== "all") {
      params.set(key, value);
    } else {
      params.delete(key);
    }
    params.set("page", "1");
    router.push(`/crm/calls?${params.toString()}`);
  };

  const filtered = direction !== "all" || disposition !== "all" || !!urlParams?.get("agentId");
  const showCounts = !!outcomeCounts && direction === "all" && !urlParams?.get("agentId");
  const countOf = (value: string) =>
    showCounts ? (outcomeCounts!.find((c) => c.disposition === value)?.count ?? 0) : null;

  const pageHref = (to: number) => {
    const params = new URLSearchParams(urlParams?.toString() ?? "");
    params.set("page", String(to));
    return `/crm/calls?${params.toString()}`;
  };

  return (
    // One list card: the outcomes as tabs, the direction filter, the rows, the pages.
    <ListCard>
      <ListTabs label="Calls by outcome">
        <ListTab
          active={disposition === "all"}
          count={showCounts && typeof allCount === "number" ? allCount : null}
          onClick={() => handleFilterChange("disposition", "all")}
        >
          All
        </ListTab>
        {OUTCOMES.map((o) => (
          <ListTab
            key={o.value}
            active={disposition === o.value}
            count={countOf(o.value)}
            onClick={() => handleFilterChange("disposition", o.value)}
          >
            {o.label}
          </ListTab>
        ))}
      </ListTabs>

      <ListToolbar
        className="[&_[data-slot=select-trigger]]:h-10 [&_[data-slot=select-trigger]]:rounded-[9px] [&_[data-slot=select-trigger]]:text-[13px] [&_[data-slot=select-trigger]]:font-[535] md:[&_[data-slot=select-trigger]]:h-[38px]"
        end={
          total > 0 ? (
            <span className="text-[12.5px] tabular-nums text-muted-foreground">
              {total.toLocaleString("en-IN")} {total === 1 ? "call" : "calls"}
            </span>
          ) : undefined
        }
      >
        <Select value={direction} onValueChange={(v) => handleFilterChange("direction", v)}>
          <SelectTrigger className="w-full sm:w-[170px]" aria-label="Direction">
            <SelectValue placeholder="Direction" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All directions</SelectItem>
            <SelectItem value="INBOUND">Inbound</SelectItem>
            <SelectItem value="OUTBOUND">Outbound</SelectItem>
          </SelectContent>
        </Select>
      </ListToolbar>

      <ListBody>
        {data.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={<SearchX />}
              title="No calls match these filters"
              description="Try another outcome or direction, or clear the filters to see every call."
              action={
                <Button variant="outline" onClick={() => router.push("/crm/calls")}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={<Phone />}
              title="No calls logged yet"
              description="Use Log call after a call. It is listed here with its outcome, duration and recording."
            />
          )
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Contact</TableHead>
                <TableHead className="w-[110px]">Direction</TableHead>
                <TableHead>Outcome</TableHead>
                <TableHead className="w-[100px]">Duration</TableHead>
                <TableHead>Recording</TableHead>
                <TableHead>Agent</TableHead>
                <TableHead>AI insights</TableHead>
                <TableHead>Date</TableHead>
                <TableHead className="w-[60px]">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((log) => {
                const name = `${log.contact.firstName} ${log.contact.lastName}`.trim();
                const outcome = OUTCOME_BY_VALUE.get(log.disposition);
                const inbound = log.communication.direction === "INBOUND";
                return (
                  <TableRow key={log.id}>
                    <TableCell>
                      <RowTitle
                        lead={<Face name={name} seed={log.contact.id} />}
                        sub={log.contact.phone || log.contact.email || undefined}
                      >
                        {name}
                      </RowTitle>
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        {inbound ? (
                          <PhoneIncoming className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
                        ) : (
                          <PhoneOutgoing className="size-4 text-blue-600 dark:text-blue-400" aria-hidden />
                        )}
                        {inbound ? "Inbound" : "Outbound"}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge variant={outcome?.tone ?? "grey"} dot>
                        {outcome?.label ?? CALL_DISPOSITION_LABELS[log.disposition] ?? log.disposition}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {formatDuration(log.durationSeconds)}
                    </TableCell>
                    <TableCell>
                      {log.recordingUrl ? (
                        <audio controls preload="none" className="h-8 w-36">
                          <source src={log.recordingUrl} type="audio/mpeg" />
                        </audio>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>{log.agent.name || log.agent.email}</TableCell>
                    <TableCell>
                      {log.communication.metadata?.isAiTranscription ? (
                        <CallInsightsDialog
                          content={log.communication.content}
                          metadata={log.communication.metadata}
                        />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {format(istWallClock(log.createdAt), "MMM d, h:mm a")}
                    </TableCell>
                    <TableCell>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-10 rounded-[10px] md:size-9"
                            aria-label={`Delete the call with ${name}`}
                          >
                            <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete call log</AlertDialogTitle>
                            <AlertDialogDescription>
                              This will permanently delete this call log. This
                              action cannot be undone.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() => handleDelete(log.id)}
                              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            >
                              Delete
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </ListBody>

      {totalPages > 1 && (
        <ListPager
          summary={listRange(page, limit, total)}
          page={page}
          pageCount={totalPages}
          onPage={(to) => router.push(pageHref(to))}
        />
      )}
    </ListCard>
  );
}
