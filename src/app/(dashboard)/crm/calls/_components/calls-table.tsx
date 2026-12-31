"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { format } from "date-fns";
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
import { PhoneIncoming, PhoneOutgoing, Trash2 } from "lucide-react";
import { ListBody, ListCard, ListPager, ListToolbar, listRange } from "@/components/ui/list-card";
import { deleteCallLog } from "@/actions/call.actions";
import { toast } from "sonner";
import {
  CALL_DISPOSITION_LABELS,
  CALL_DISPOSITION_COLORS,
} from "@/lib/constants";
import { CallInsightsDialog } from "@/components/crm/call-insights-dialog";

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
}

export function CallsTable({ data, total, page, limit }: CallsTableProps) {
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

  const pageHref = (to: number) => {
    const params = new URLSearchParams(urlParams?.toString() ?? "");
    params.set("page", String(to));
    return `/crm/calls?${params.toString()}`;
  };

  return (
    // One list card: the two filters, then the rows, then the pages.
    <ListCard>
      <ListToolbar className="[&_[data-slot=select-trigger]]:h-10 [&_[data-slot=select-trigger]]:rounded-[10px] [&_[data-slot=select-trigger]]:text-[12.7px] [&_[data-slot=select-trigger]]:font-semibold md:[&_[data-slot=select-trigger]]:h-[38px]">
        <Select value={direction} onValueChange={(v) => handleFilterChange("direction", v)}>
          <SelectTrigger className="w-[calc(50%-4px)] sm:w-[160px]" aria-label="Direction">
            <SelectValue placeholder="Direction" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All directions</SelectItem>
            <SelectItem value="INBOUND">Inbound</SelectItem>
            <SelectItem value="OUTBOUND">Outbound</SelectItem>
          </SelectContent>
        </Select>

        <Select value={disposition} onValueChange={(v) => handleFilterChange("disposition", v)}>
          <SelectTrigger className="w-[calc(50%-4px)] sm:w-[190px]" aria-label="Disposition">
            <SelectValue placeholder="Disposition" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All dispositions</SelectItem>
            <SelectItem value="COMPLETED">Completed</SelectItem>
            <SelectItem value="NO_ANSWER">No answer</SelectItem>
            <SelectItem value="BUSY">Busy</SelectItem>
            <SelectItem value="VOICEMAIL">Voicemail</SelectItem>
            <SelectItem value="WRONG_NUMBER">Wrong number</SelectItem>
            <SelectItem value="CALLBACK_REQUESTED">Callback requested</SelectItem>
          </SelectContent>
        </Select>
      </ListToolbar>

      <ListBody>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="md:pl-[19px]">Contact</TableHead>
              <TableHead className="w-[100px]">Direction</TableHead>
              <TableHead>Disposition</TableHead>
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
            {data.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className="h-24 text-center text-muted-foreground"
                >
                  No call logs found. Log your first call.
                </TableCell>
              </TableRow>
            ) : (
              data.map((log) => (
                <TableRow key={log.id}>
                  <TableCell className="md:pl-[19px]">
                    <div>
                      <p className="font-medium">
                        {log.contact.firstName} {log.contact.lastName}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {log.contact.phone || log.contact.email}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      {log.communication.direction === "INBOUND" ? (
                        <PhoneIncoming className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <PhoneOutgoing className="h-4 w-4 text-blue-500" />
                      )}
                      <span className="text-xs">
                        {log.communication.direction === "INBOUND" ? "Inbound" : "Outbound"}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant="outline"
                      className={
                        CALL_DISPOSITION_COLORS[log.disposition] || ""
                      }
                    >
                      {CALL_DISPOSITION_LABELS[log.disposition] ||
                        log.disposition}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-sm">
                    {formatDuration(log.durationSeconds)}
                  </TableCell>
                  <TableCell>
                    {log.recordingUrl ? (
                      <audio controls preload="none" className="h-8 w-36">
                        <source src={log.recordingUrl} type="audio/mpeg" />
                      </audio>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">
                    {log.agent.name || log.agent.email}
                  </TableCell>
                  <TableCell>
                    {log.communication.metadata?.isAiTranscription ? (
                      <CallInsightsDialog 
                        content={log.communication.content} 
                        metadata={log.communication.metadata} 
                      />
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {format(new Date(log.createdAt), "MMM d, h:mm a")}
                  </TableCell>
                  <TableCell>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-10 rounded-[10px] md:size-9"
                          aria-label="Delete call log"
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
              ))
            )}
          </TableBody>
        </Table>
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
