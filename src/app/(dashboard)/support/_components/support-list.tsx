"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, LifeBuoy } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatTile } from "@/components/ui/stat-tile";
import { StatusPill } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { createTicket, getTicketFormOptions, type TicketRow } from "@/actions/support.actions";
import { useRememberedState } from "@/hooks/use-remembered-state";
import {
  STATUS_LABEL,
  PRIORITY_LABEL,
  PRIORITIES,
  statusHue,
  priorityHue,
  fmtRelative,
} from "./support-format";
import { Face, ListBody, ListCard, ListSearch, ListTab, ListTabs, ListToolbar } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { istTodayKey } from "@/lib/india-time";

const FILTERS = [
  { value: "ALL", label: "All" },
  { value: "OPEN", label: "Open" },
  { value: "IN_PROGRESS", label: "In progress" },
  { value: "RESOLVED", label: "Resolved" },
  { value: "CLOSED", label: "Closed" },
];

export function SupportList({
  tickets,
  canWrite,
}: {
  tickets: TicketRow[];
  canWrite: boolean;
}) {
  const [filter, setFilter] = useRememberedState<string>("support-list:status", "ALL", {
    accept: (v) => FILTERS.some((f) => f.value === v),
  });
  const [query, setQuery] = useRememberedState<string>("support-list:search", "");

  // India's month start, so the server and the browser count the same tickets.
  const monthStart = new Date(`${istTodayKey().slice(0, 7)}-01T00:00:00+05:30`).toISOString();

  const open = tickets.filter((t) => t.status === "OPEN").length;
  const inProgress = tickets.filter((t) => t.status === "IN_PROGRESS").length;
  const urgent = tickets.filter(
    (t) => t.priority === "URGENT" && t.status !== "RESOLVED" && t.status !== "CLOSED"
  ).length;
  const resolvedThisMonth = tickets.filter(
    (t) => t.status === "RESOLVED" && t.updatedAt >= monthStart
  ).length;

  const filtered = tickets.filter((t) => {
    if (filter !== "ALL" && t.status !== filter) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      return (
        t.subject.toLowerCase().includes(q) ||
        t.ticketNumber.toLowerCase().includes(q) ||
        (t.contactName ?? "").toLowerCase().includes(q) ||
        (t.assigneeName ?? "").toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="flex flex-col gap-5">
      <MetricStrip>
        <StatTile label="Open" value={open} sub="Not picked up yet" />
        <StatTile label="In progress" value={inProgress} sub="Being worked on" />
        <StatTile label="Urgent (active)" value={urgent} sub={urgent > 0 ? "Needs attention first" : "None right now"} />
        <StatTile label="Resolved this month" value={resolvedThisMonth} sub="Fixed, not closed yet" />
      </MetricStrip>

      <ListCard>
        <ListTabs label="Filter tickets by status">
          {FILTERS.map((f) => (
            <ListTab
              key={f.value}
              active={filter === f.value}
              count={f.value === "ALL" ? tickets.length : tickets.filter((t) => t.status === f.value).length}
              onClick={() => setFilter(f.value)}
            >
              {f.label}
            </ListTab>
          ))}
        </ListTabs>
        <ListToolbar>
          <ListSearch
            placeholder="Search tickets"
            aria-label="Search tickets"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </ListToolbar>
        <ListBody>
          {filtered.length === 0 ? (
            <EmptyState
              icon={<LifeBuoy className="size-6" />}
              title={tickets.length === 0 ? "No tickets yet" : "No tickets match"}
              description={
                tickets.length === 0
                  ? canWrite
                    ? "Use New ticket to write down a customer issue, then assign it and reply until it is resolved."
                    : "No support tickets have been raised yet."
                  : "Try a different tab or search."
              }
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Ticket</TableHead>
                  <TableHead>Priority</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Assignee</TableHead>
                  <TableHead>Contact</TableHead>
                  <TableHead className="text-right">Updated</TableHead>
                  <TableHead className="w-[34px]"><span className="sr-only">Open</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell>
                      <RowTitle
                        href={`/support/${t.id}`}
                        sub={t.category ? `${t.ticketNumber} · ${t.category}` : t.ticketNumber}
                      >
                        {t.subject}
                      </RowTitle>
                    </TableCell>
                    <TableCell>
                      <StatusPill label={PRIORITY_LABEL[t.priority] ?? t.priority} hue={priorityHue(t.priority)} size="xs" />
                    </TableCell>
                    <TableCell>
                      <StatusPill label={STATUS_LABEL[t.status] ?? t.status} hue={statusHue(t.status)} size="xs" />
                    </TableCell>
                    <TableCell>
                      {t.assigneeName ? (
                        <span className="flex items-center gap-2">
                          <Face name={t.assigneeName} className="size-[26px] text-[10.5px]" />
                          {t.assigneeName}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">Unassigned</span>
                      )}
                    </TableCell>
                    <TableCell>{t.contactName ?? "—"}</TableCell>
                    <TableCell className="text-right text-[12px] tabular-nums text-muted-foreground">
                      {fmtRelative(t.updatedAt)}
                    </TableCell>
                    <TableRowChevron href={`/support/${t.id}`} label={`Open ${t.ticketNumber}`} />
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </ListBody>
      </ListCard>
    </div>
  );
}

/** The page's main action: drawn beside the title by the page, only for people who may write. */
export function NewTicketDialog() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [contacts, setContacts] = React.useState<{ id: string; name: string }[]>([]);
  const [loadingOpts, setLoadingOpts] = React.useState(false);
  const [subject, setSubject] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [priority, setPriority] = React.useState("MEDIUM");
  const [category, setCategory] = React.useState("");
  const [contactId, setContactId] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open || contacts.length > 0) return;
    setLoadingOpts(true);
    getTicketFormOptions()
      .then((res) => {
        if (res.success) setContacts(res.data.contacts);
        else toast.error(res.error);
      })
      .finally(() => setLoadingOpts(false));
  }, [open, contacts.length]);

  async function handleCreate() {
    if (!subject.trim()) {
      toast.error("Subject is required");
      return;
    }
    setSubmitting(true);
    const res = await createTicket({
      subject: subject.trim(),
      description: description.trim() || undefined,
      priority,
      category: category.trim() || undefined,
      contactId: contactId || undefined,
    });
    setSubmitting(false);
    if (res.success) {
      toast.success("Ticket created");
      setOpen(false);
      router.push(`/support/${res.data.id}`);
    } else {
      toast.error(res.error);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button type="button" className={LOOK_BUTTON_MAIN} onClick={() => setOpen(true)}>
        <Plus className="size-4" /> New ticket
      </button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New support ticket</DialogTitle>
          <DialogDescription>
            Capture a customer issue. You can assign and reply once it&apos;s open.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-1">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tkt-subject">Subject</Label>
            <Input
              id="tkt-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Short summary of the issue"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tkt-desc">Description</Label>
            <Textarea
              id="tkt-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What happened? (optional — becomes the first message)"
              rows={4}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>Priority</Label>
              <Select value={priority} onValueChange={setPriority}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRIORITIES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {PRIORITY_LABEL[p]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tkt-cat">Category</Label>
              <Input
                id="tkt-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="e.g. Billing"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>Contact</Label>
            <Select value={contactId} onValueChange={setContactId} disabled={loadingOpts}>
              <SelectTrigger>
                <SelectValue placeholder={loadingOpts ? "Loading…" : "Link a contact (optional)"} />
              </SelectTrigger>
              <SelectContent>
                {contacts.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={handleCreate} disabled={submitting}>
            {submitting ? "Creating…" : "Create ticket"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
