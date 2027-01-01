"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Loader2, LifeBuoy, Inbox, BookOpen, Headphones, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TabsContent } from "@/components/ui/tabs";
import { RememberedTabs } from "@/components/view-memory/remembered-tabs";
import { StatusPill } from "@/components/shared/status-pill";
import { formatDate } from "@/lib/utils";
import { createTicket, seedHelpdeskCategories } from "@/actions/hr-helpdesk.actions";
import { LOOK_LABEL } from "@/lib/ui/workspace-look";
import { ListBody, ListCard, ListTabsList, ListTabsTrigger, ListToolbar, listToolClass } from "@/components/ui/list-card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";

export const HD_STATUS_HUE: Record<string, "slate" | "amber" | "blue" | "emerald" | "neutral"> = { OPEN: "slate", IN_PROGRESS: "amber", WAITING: "blue", RESOLVED: "emerald", CLOSED: "neutral" };
export const HD_STATUS_LABEL: Record<string, string> = { OPEN: "Open", IN_PROGRESS: "In progress", WAITING: "Waiting", RESOLVED: "Resolved", CLOSED: "Closed" };
export const HD_PRIO_HUE: Record<string, "slate" | "blue" | "amber" | "red"> = { LOW: "slate", MEDIUM: "blue", HIGH: "amber", URGENT: "red" };

interface Ticket { id: string; number: number; subject: string; status: string; priority: string; createdAt: string; category: { name: string } | null; requesterId?: string; assigneeId?: string | null }
interface Cat { id: string; name: string; slaHours: number }
interface Article { id: string; title: string; body: string; isPublished: boolean; category: { name: string } | null }

export function HelpdeskHome({
  mine, assigned, isAgent, queue, requesters, articles, canAdmin,
}: {
  mine: Ticket[]; assigned: Ticket[]; isAgent: boolean; queue: Ticket[]; requesters: Record<string, { name: string | null }>;
  articles: Article[]; canAdmin: boolean;
}) {
  return (
    <ListCard>
      <RememberedTabs name="helpdesk-home:tab" defaultValue="mine" values={isAgent ? ["mine", "queue", "kb"] : ["mine", "kb"]}>
        <ListTabsList>
          <ListTabsTrigger value="mine" icon={<LifeBuoy />} count={mine.length + (isAgent ? assigned.length : 0)}>My tickets</ListTabsTrigger>
          {isAgent && <ListTabsTrigger value="queue" icon={<Headphones />} count={queue.length}>Agent queue</ListTabsTrigger>}
          <ListTabsTrigger value="kb" icon={<BookOpen />} count={articles.length}>Knowledge base</ListTabsTrigger>
        </ListTabsList>

        <TabsContent value="mine" className="mt-0">
          {isAgent && assigned.length > 0 && (
            <>
              <div className={`${LOOK_LABEL} px-[15px] pb-2 pt-4 sm:px-[22px]`}>Assigned to you</div>
              <ListBody><TicketList tickets={assigned} /></ListBody>
            </>
          )}
          {isAgent && <div className={`${LOOK_LABEL} px-[15px] pb-2 pt-4 sm:px-[22px]`}>Raised by you</div>}
          <ListBody>
            {mine.length === 0 ? (
              <EmptyState
                icon={<LifeBuoy />}
                title="No tickets yet"
                description="Raise one with Raise a ticket and HR will pick it up. You can follow it here until it is closed."
              />
            ) : <TicketList tickets={mine} />}
          </ListBody>
        </TabsContent>

        {isAgent && (
          <TabsContent value="queue" className="mt-0">
            <ListBody>
              {queue.length === 0 ? (
                <EmptyState icon={<Inbox />} title="The queue is clear" description="New tickets from the team show here, the most urgent first." />
              ) : <TicketList tickets={queue} showRequester requesters={requesters} />}
            </ListBody>
          </TabsContent>
        )}

        <TabsContent value="kb" className="mt-0">
          {canAdmin && (
            <ListToolbar>
              <Link href="/people/helpdesk?kb=new" className={listToolClass()}>Manage articles</Link>
            </ListToolbar>
          )}
          <ListBody>
            {articles.length === 0 ? (
              <EmptyState
                icon={<BookOpen />}
                title="No articles yet"
                description={canAdmin ? "Publish answers to common questions so the team can help themselves." : "HR has not published any answers yet. Raise a ticket instead."}
              />
            ) : (
              <div className="divide-y divide-[color:var(--look-rule,var(--border))]">
                {articles.map((a) => (
                  <details key={a.id} className="group px-[15px] py-[14px] sm:px-[22px]">
                    <summary className="flex min-h-10 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-[8px] text-[13.7px] font-[620] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
                      {a.title}
                      {a.category ? <span className="text-[12px] font-normal text-muted-foreground">{a.category.name}</span> : null}
                      {!a.isPublished && <Badge variant="grey">Draft</Badge>}
                    </summary>
                    <p className="mt-2 whitespace-pre-wrap pl-6 text-[13px] leading-relaxed text-muted-foreground">{a.body}</p>
                  </details>
                ))}
              </div>
            )}
          </ListBody>
        </TabsContent>
      </RememberedTabs>
    </ListCard>
  );
}

function TicketList({ tickets, showRequester, requesters }: { tickets: Ticket[]; showRequester?: boolean; requesters?: Record<string, { name: string | null }> }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Subject</TableHead>
          <TableHead>Topic</TableHead>
          {showRequester && <TableHead>Raised by</TableHead>}
          <TableHead>Raised on</TableHead>
          <TableHead>Priority</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="w-[34px]"><span className="sr-only">Open</span></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tickets.map((t) => (
          <TableRow key={t.id}>
            <TableCell>
              <RowTitle sub={<span className="numeric">#{t.number}</span>} href={`/people/helpdesk/${t.id}`}>{t.subject}</RowTitle>
            </TableCell>
            <TableCell>{t.category?.name ?? "Uncategorised"}</TableCell>
            {showRequester && <TableCell>{requesters?.[t.requesterId ?? ""]?.name ?? "—"}</TableCell>}
            <TableCell>{formatDate(t.createdAt)}</TableCell>
            <TableCell><StatusPill label={t.priority[0] + t.priority.slice(1).toLowerCase()} hue={HD_PRIO_HUE[t.priority]} size="xs" /></TableCell>
            <TableCell><StatusPill label={HD_STATUS_LABEL[t.status]} hue={HD_STATUS_HUE[t.status]} size="xs" /></TableCell>
            <TableRowChevron href={`/people/helpdesk/${t.id}`} label={`Open ticket ${t.number}`} />
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function RaiseDialog({ categories }: { categories: Cat[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [subject, setSubject] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [categoryId, setCategoryId] = React.useState("");
  const [priority, setPriority] = React.useState("MEDIUM");

  async function submit() {
    setError(null);
    if (!subject.trim() || !description.trim()) { setError("Subject and details are required."); return; }
    setBusy(true);
    const res = await createTicket({ subject, description, categoryId: categoryId || undefined, priority });
    setBusy(false);
    if (!res.success) { setError(res.error); return; }
    setOpen(false); setSubject(""); setDescription(""); setCategoryId("");
    router.push(`/people/helpdesk/${res.data.id}`);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button className="gap-1.5"><Plus className="size-4" /> Raise a ticket</Button></DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Raise an HR ticket</DialogTitle><DialogDescription>Payroll, leave, IT access, documents — we’ll route it to the right person.</DialogDescription></DialogHeader>
        <div className="space-y-3 py-2">
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" />
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe your request…" className="h-28 w-full resize-y rounded-md border bg-background p-2.5 text-body outline-none focus:ring-2 focus:ring-ring" />
          <div className="grid grid-cols-2 gap-3">
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger><SelectValue placeholder="Category" /></SelectTrigger>
              <SelectContent>{categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{["LOW", "MEDIUM", "HIGH", "URGENT"].map((p) => <SelectItem key={p} value={p}>{p[0] + p.slice(1).toLowerCase()}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy} className="gap-1.5">{busy && <Loader2 className="size-4 animate-spin" />} Submit</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SeedCategoriesButton() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button variant="outline" disabled={busy} onClick={async () => { setBusy(true); await seedHelpdeskCategories(); setBusy(false); router.refresh(); }}>
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : "Set up categories"}
    </Button>
  );
}
