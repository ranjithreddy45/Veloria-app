"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, Loader2, Bell, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  upsertReminderRule, toggleReminderRule, deleteReminderRule,
} from "@/actions/hr-reminder.actions";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ListBody, ListCard, ListFooter, ListSearch, ListTab, ListTabs, ListToolbar } from "@/components/ui/list-card";

export interface ReminderRule {
  id: string;
  name: string;
  trigger: string;
  daysBefore: number;
  channel: string;
  audienceRole: string | null;
  messageTpl: string | null;
  active: boolean;
  lastRunOn: string | Date | null;
}

// Option lists live in the client component (server actions can only export async fns).
const TRIGGER_OPTIONS: { value: string; label: string }[] = [
  { value: "BIRTHDAY", label: "Birthday" },
  { value: "WORK_ANNIVERSARY", label: "Work anniversary" },
  { value: "DOC_EXPIRY", label: "Document expiry" },
  { value: "PROBATION_END", label: "Probation end" },
  { value: "CONTRACT_END", label: "Contract end" },
];
const CHANNEL_OPTIONS: { value: string; label: string }[] = [
  { value: "EMAIL", label: "Email" },
  { value: "INAPP", label: "In-app" },
];

const TRIGGER_LABELS = Object.fromEntries(TRIGGER_OPTIONS.map((o) => [o.value, o.label]));
const CHANNEL_LABELS = Object.fromEntries(CHANNEL_OPTIONS.map((o) => [o.value, o.label]));

/** The page's main button, for the title row. */
export function AddReminderButton() {
  return <RuleDialog />;
}

export function RemindersAdmin({ rules }: { rules: ReminderRule[] }) {
  // The tabs and the search box only narrow what is drawn.
  const [tab, setTab] = React.useState<"ALL" | "ON" | "OFF">("ALL");
  const [q, setQ] = React.useState("");
  const needle = q.trim().toLowerCase();
  const onCount = rules.filter((r) => r.active).length;
  const shown = rules.filter(
    (r) =>
      (tab === "ALL" || (tab === "ON" ? r.active : !r.active)) &&
      (!needle || r.name.toLowerCase().includes(needle) || String(TRIGGER_LABELS[r.trigger] ?? "").toLowerCase().includes(needle)),
  );

  return (
    <ListCard>
      <ListTabs label="Reminders by status">
        <ListTab active={tab === "ALL"} onClick={() => setTab("ALL")} count={rules.length}>All</ListTab>
        <ListTab active={tab === "ON"} onClick={() => setTab("ON")} count={onCount}>Active</ListTab>
        <ListTab active={tab === "OFF"} onClick={() => setTab("OFF")} count={rules.length - onCount}>Inactive</ListTab>
      </ListTabs>
      <ListToolbar>
        <ListSearch value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search reminders" aria-label="Search reminders by name or rule" />
      </ListToolbar>
      <ListBody>
        {shown.length === 0 ? (
          <EmptyState
            icon={rules.length === 0 ? <Bell /> : <SearchX />}
            title={rules.length === 0 ? "No reminders yet" : "No reminder matches"}
            description={rules.length === 0
              ? "Add one with Add reminder to tell the team ahead of birthdays, work anniversaries, document expiries and more."
              : "Try another tab, or clear the search box."}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reminder</TableHead>
                <TableHead className="text-right">Lead time</TableHead>
                <TableHead>Sent by</TableHead>
                <TableHead>Recipient</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-[88px] text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <RowTitle sub={TRIGGER_LABELS[r.trigger] ?? r.trigger}>{r.name}</RowTitle>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.daysBefore} {r.daysBefore === 1 ? "day" : "days"}
                  </TableCell>
                  <TableCell>{CHANNEL_LABELS[r.channel] ?? r.channel}</TableCell>
                  <TableCell>{r.audienceRole || "The employee"}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2.5">
                      <ActiveToggle id={r.id} active={r.active} />
                      <Badge variant={r.active ? "teal" : "gold"} dot>{r.active ? "Active" : "Inactive"}</Badge>
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-0.5">
                      <RuleDialog existing={r} />
                      <DeleteButton id={r.id} />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </ListBody>
      <ListFooter>
        <span>Active reminders are checked once a day and sent when their date is the set number of days away.</span>
      </ListFooter>
    </ListCard>
  );
}

function ActiveToggle({ id, active }: { id: string; active: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  return (
    <Switch
      checked={active}
      disabled={pending}
      onCheckedChange={() => {
        startTransition(async () => {
          const res = await toggleReminderRule(id);
          if (!res.success) { toast.error(res.error); return; }
          router.refresh();
        });
      }}
      aria-label="Toggle rule active"
    />
  );
}

function DeleteButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  return (
    <Button
      variant="ghost" size="icon" className="size-8 text-muted-foreground hover:text-destructive"
      disabled={pending}
      onClick={() => {
        startTransition(async () => {
          const res = await deleteReminderRule(id);
          if (!res.success) { toast.error(res.error); return; }
          router.refresh();
        });
      }}
      title="Delete rule"
    >
      {pending ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
    </Button>
  );
}

function RuleDialog({ existing }: { existing?: ReminderRule }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  const [name, setName] = React.useState(existing?.name ?? "");
  const [trigger, setTrigger] = React.useState(existing?.trigger ?? "BIRTHDAY");
  const [daysBefore, setDaysBefore] = React.useState(String(existing?.daysBefore ?? 0));
  const [channel, setChannel] = React.useState(existing?.channel ?? "EMAIL");
  const [audienceRole, setAudienceRole] = React.useState(existing?.audienceRole ?? "");
  const [messageTpl, setMessageTpl] = React.useState(existing?.messageTpl ?? "");

  function reset() {
    setName(""); setTrigger("BIRTHDAY"); setDaysBefore("0");
    setChannel("EMAIL"); setAudienceRole(""); setMessageTpl("");
  }

  function save() {
    startTransition(async () => {
      const res = await upsertReminderRule({
        id: existing?.id,
        name,
        trigger,
        daysBefore: Number(daysBefore),
        channel,
        audienceRole: audienceRole || undefined,
        messageTpl: messageTpl || undefined,
        active: existing?.active ?? true,
      });
      if (!res.success) { toast.error(res.error); return; }
      setOpen(false);
      if (!existing) reset();
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {existing ? (
          <Button variant="ghost" size="icon" className="size-10 text-muted-foreground sm:size-8" aria-label={`Edit ${existing.name}`}>
            <Pencil className="size-4" />
          </Button>
        ) : (
          <Button className="gap-1.5"><Plus className="size-4" /> Add reminder</Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{existing ? "Edit reminder" : "New reminder"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5">
            <Label className="text-detail">Name</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Birthday wishes"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-detail">Trigger</Label>
              <Select value={trigger} onValueChange={setTrigger}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TRIGGER_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-detail">Days before</Label>
              <Input
                type="number" min={0} step={1}
                value={daysBefore}
                onChange={(e) => setDaysBefore(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Channel</Label>
            <Select value={channel} onValueChange={setChannel}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {CHANNEL_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Audience role <span className="text-muted-foreground">(optional)</span></Label>
            <Input
              value={audienceRole}
              onChange={(e) => setAudienceRole(e.target.value)}
              placeholder="e.g. HR_MANAGER — leave blank to notify the employee"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Message template <span className="text-muted-foreground">(optional)</span></Label>
            <Textarea
              value={messageTpl}
              onChange={(e) => setMessageTpl(e.target.value)}
              placeholder="Happy birthday, {{name}}!"
              rows={3}
            />
            <p className="text-meta text-muted-foreground">
              Use <code className="rounded bg-muted px-1 py-0.5">{"{{name}}"}</code> and{" "}
              <code className="rounded bg-muted px-1 py-0.5">{"{{date}}"}</code> as placeholders.
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
          <Button onClick={save} disabled={pending} className="gap-1.5">
            {pending && <Loader2 className="size-4 animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
