"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, Pencil, Loader2, Star, Power, Trash2, CalendarClock, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  upsertPolicy, setDefaultPolicy, togglePolicy, deletePolicy,
  type AttendancePolicyDto,
} from "@/actions/hr-attendance-policy.actions";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ListBody, ListCard, ListFooter, ListSearch, ListTab, ListTabs, ListToolbar } from "@/components/ui/list-card";

const DAYS = [
  { value: 0, label: "Sun" },
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
];

function WeeklyOffChips({ offs }: { offs: number[] }) {
  if (!offs || offs.length === 0) return <span className="text-detail text-muted-foreground">None</span>;
  const set = new Set(offs);
  return (
    <div className="flex flex-wrap gap-1">
      {DAYS.filter((d) => set.has(d.value)).map((d) => (
        <span
          key={d.value}
          className="rounded-md bg-warning/12 px-1.5 py-0.5 text-meta font-medium text-warning"
        >
          {d.label}
        </span>
      ))}
    </div>
  );
}

export function PolicyAdmin({ policies }: { policies: AttendancePolicyDto[] }) {
  const router = useRouter();
  const [pending, setPending] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<"ALL" | "ACTIVE" | "INACTIVE">("ALL");
  const [q, setQ] = React.useState("");

  async function onSetDefault(id: string) {
    setPending(id);
    const res = await setDefaultPolicy(id);
    setPending(null);
    if (!res.success) { toast.error(res.error); return; }
    toast.success("Default policy updated.");
    router.refresh();
  }

  async function onToggle(id: string) {
    setPending(id);
    const res = await togglePolicy(id);
    setPending(null);
    if (!res.success) { toast.error(res.error); return; }
    toast.success(res.data.active ? "Policy activated." : "Policy deactivated.");
    router.refresh();
  }

  async function onDelete(id: string) {
    setPending(id);
    const res = await deletePolicy(id);
    setPending(null);
    if (!res.success) { toast.error(res.error); return; }
    toast.success("Policy deleted.");
    router.refresh();
  }

  // The tabs and the search box only narrow what is drawn.
  const activeCount = policies.filter((p) => p.active).length;
  const needle = q.trim().toLowerCase();
  const shown = policies.filter(
    (p) =>
      (tab === "ALL" || (tab === "ACTIVE" ? p.active : !p.active)) &&
      (!needle || p.name.toLowerCase().includes(needle)),
  );

  return (
    <ListCard>
      <ListTabs label="Attendance policies by status">
        <ListTab active={tab === "ALL"} onClick={() => setTab("ALL")} count={policies.length}>All</ListTab>
        <ListTab active={tab === "ACTIVE"} onClick={() => setTab("ACTIVE")} count={activeCount}>Active</ListTab>
        <ListTab active={tab === "INACTIVE"} onClick={() => setTab("INACTIVE")} count={policies.length - activeCount}>Inactive</ListTab>
      </ListTabs>
      <ListToolbar>
        <ListSearch value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search attendance policy" aria-label="Search attendance policies by name" />
      </ListToolbar>

      {shown.length === 0 ? (
        <ListBody>
          <EmptyState
            icon={policies.length === 0 ? <CalendarClock /> : <SearchX />}
            title={policies.length === 0 ? "No policies yet" : "No policy matches"}
            description={policies.length === 0
              ? "Add the first one with Add policy and mark it as the default."
              : "Try another tab, or clear the search box."}
          />
        </ListBody>
      ) : (
        <ListBody>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Policy</TableHead>
                <TableHead className="text-right">Grace</TableHead>
                <TableHead className="text-right">Half-day after</TableHead>
                <TableHead className="text-right">Full day</TableHead>
                <TableHead className="text-right">Late→LOP</TableHead>
                <TableHead>Weekly offs</TableHead>
                <TableHead>Overtime</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((p) => {
                const busy = pending === p.id;
                return (
                  <TableRow key={p.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <b className="font-[620]">{p.name}</b>
                        {p.isDefault && <Badge variant="purple">Default</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{p.graceMinutes}m</TableCell>
                    <TableCell className="text-right tabular-nums">{p.halfDayAfterMinutes}m</TableCell>
                    <TableCell className="text-right tabular-nums">{p.fullDayMinutes}m</TableCell>
                    <TableCell className="text-right tabular-nums">{p.lateMarksToLop}</TableCell>
                    <TableCell><WeeklyOffChips offs={p.weeklyOffs} /></TableCell>
                    <TableCell>
                      {p.otEnabled
                        ? <span className="text-detail">×{p.otMultiplier}</span>
                        : <span className="text-detail text-muted-foreground">Off</span>}
                    </TableCell>
                    <TableCell>
                      <Badge variant={p.active ? "teal" : "gold"} dot>{p.active ? "Active" : "Inactive"}</Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        {!p.isDefault && (
                          <Button
                            variant="ghost" size="icon" className="size-10 text-muted-foreground sm:size-8"
                            title="Set as default" aria-label={`Make ${p.name} the default`} disabled={busy}
                            onClick={() => onSetDefault(p.id)}
                          >
                            <Star className="size-4" />
                          </Button>
                        )}
                        <Button
                          variant="ghost" size="icon" className="size-10 text-muted-foreground sm:size-8"
                          title={p.active ? "Deactivate" : "Activate"} aria-label={`${p.active ? "Deactivate" : "Activate"} ${p.name}`} disabled={busy}
                          onClick={() => onToggle(p.id)}
                        >
                          {busy ? <Loader2 className="size-4 animate-spin" /> : <Power className="size-4" />}
                        </Button>
                        <PolicyDialog existing={p} />
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="ghost" size="icon"
                              className="size-10 text-muted-foreground hover:text-destructive sm:size-8"
                              title="Delete" aria-label={`Delete ${p.name}`} disabled={busy || p.isDefault}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Delete “{p.name}”?</AlertDialogTitle>
                              <AlertDialogDescription>
                                This removes the policy permanently. This can’t be undone.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction
                                onClick={() => onDelete(p.id)}
                                className="bg-destructive text-white hover:bg-destructive/90"
                              >
                                Delete
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </ListBody>
      )}
      <ListFooter>
        <span>
          Each policy sets how check-in times become an attendance status. Using a policy in the attendance and
          loss-of-pay calculation is set up separately.
        </span>
      </ListFooter>
    </ListCard>
  );
}

/** The page's main button, for the title row. */
export function AddPolicyButton() {
  return <PolicyDialog />;
}

function PolicyDialog({ existing }: { existing?: AttendancePolicyDto }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [saving, startSaving] = React.useTransition();
  const [name, setName] = React.useState(existing?.name ?? "");
  const [grace, setGrace] = React.useState(String(existing?.graceMinutes ?? 10));
  const [halfDay, setHalfDay] = React.useState(String(existing?.halfDayAfterMinutes ?? 240));
  const [fullDay, setFullDay] = React.useState(String(existing?.fullDayMinutes ?? 480));
  const [lateToLop, setLateToLop] = React.useState(String(existing?.lateMarksToLop ?? 3));
  const [maxRegn, setMaxRegn] = React.useState(String(existing?.maxRegularizationsPerMonth ?? 3));
  const [weeklyOffs, setWeeklyOffs] = React.useState<number[]>(existing?.weeklyOffs ?? [0]);
  const [otEnabled, setOtEnabled] = React.useState(existing?.otEnabled ?? false);
  const [otMultiplier, setOtMultiplier] = React.useState(String(existing?.otMultiplier ?? 1));
  const [isDefault, setIsDefault] = React.useState(existing?.isDefault ?? false);

  // Reset local state whenever the dialog is (re)opened.
  React.useEffect(() => {
    if (!open) return;
    setName(existing?.name ?? "");
    setGrace(String(existing?.graceMinutes ?? 10));
    setHalfDay(String(existing?.halfDayAfterMinutes ?? 240));
    setFullDay(String(existing?.fullDayMinutes ?? 480));
    setLateToLop(String(existing?.lateMarksToLop ?? 3));
    setMaxRegn(String(existing?.maxRegularizationsPerMonth ?? 3));
    setWeeklyOffs(existing?.weeklyOffs ?? [0]);
    setOtEnabled(existing?.otEnabled ?? false);
    setOtMultiplier(String(existing?.otMultiplier ?? 1));
    setIsDefault(existing?.isDefault ?? false);
  }, [open, existing]);

  function toggleDay(d: number) {
    setWeeklyOffs((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()));
  }

  function save() {
    if (!name.trim()) { toast.error("Name is required."); return; }
    startSaving(async () => {
      const res = await upsertPolicy({
        id: existing?.id,
        name,
        graceMinutes: Number(grace),
        halfDayAfterMinutes: Number(halfDay),
        fullDayMinutes: Number(fullDay),
        lateMarksToLop: Number(lateToLop),
        maxRegularizationsPerMonth: Number(maxRegn),
        weeklyOffs,
        otEnabled,
        otMultiplier: Number(otMultiplier),
        isDefault,
      });
      if (!res.success) { toast.error(res.error); return; }
      toast.success(existing ? "Policy updated." : "Policy created.");
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {existing
          ? <Button variant="ghost" size="icon" className="size-10 text-muted-foreground sm:size-8" title="Edit" aria-label={`Edit ${existing.name}`}><Pencil className="size-4" /></Button>
          : <Button className="gap-1.5"><Plus className="size-4" /> Add policy</Button>}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarClock className="size-4 text-warning" />
            {existing ? "Edit policy" : "New attendance policy"}
          </DialogTitle>
        </DialogHeader>

        <div className="max-h-[65vh] space-y-4 overflow-y-auto py-2 pr-1">
          <div className="space-y-1.5">
            <Label className="text-detail">Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Standard office policy" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-detail">Grace period (minutes)</Label>
              <Input type="number" min={0} value={grace} onChange={(e) => setGrace(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-detail">Late marks → 1 LOP</Label>
              <Input type="number" min={0} value={lateToLop} onChange={(e) => setLateToLop(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-detail">Half-day after (minutes)</Label>
              <Input type="number" min={0} value={halfDay} onChange={(e) => setHalfDay(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-detail">Full-day worked (minutes)</Label>
              <Input type="number" min={0} value={fullDay} onChange={(e) => setFullDay(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-detail">Max regularizations / month</Label>
              <Input type="number" min={0} value={maxRegn} onChange={(e) => setMaxRegn(e.target.value)} />
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-detail">Weekly offs</Label>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d) => {
                const on = weeklyOffs.includes(d.value);
                return (
                  <button
                    key={d.value}
                    type="button"
                    onClick={() => toggleDay(d.value)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1 text-detail font-medium transition-colors",
                      on
                        ? "border-warning/40 bg-warning/15 text-warning"
                        : "border-border text-muted-foreground hover:bg-muted"
                    )}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-3 rounded-lg border p-3">
            <label className="flex items-center justify-between gap-3">
              <span className="text-body font-medium">Overtime enabled</span>
              <Switch checked={otEnabled} onCheckedChange={setOtEnabled} />
            </label>
            {otEnabled && (
              <div className="space-y-1.5">
                <Label className="text-detail">OT multiplier</Label>
                <Input
                  type="number" min={0} step="0.25"
                  value={otMultiplier}
                  onChange={(e) => setOtMultiplier(e.target.value)}
                  className="w-32"
                />
              </div>
            )}
          </div>

          <label className="flex items-center gap-2.5 rounded-lg border p-3">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
              className="size-4"
            />
            <span className="text-body">
              Set as the organisation default
              <span className="block text-detail text-muted-foreground">
                Only one policy can be the default; the current one is replaced.
              </span>
            </span>
          </label>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving} className="gap-1.5">
            {saving && <Loader2 className="size-4 animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
