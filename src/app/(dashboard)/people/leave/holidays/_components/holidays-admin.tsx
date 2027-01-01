"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Pencil, Trash2, Loader2, CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { upsertHoliday, deleteHoliday } from "@/actions/hr-leave.actions";
import { LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { istDateKey } from "@/lib/home/ist";

export interface Holiday {
  id: string;
  name: string;
  date: string; // yyyy-mm-dd
  year: number;
}

// Format a yyyy-mm-dd key without timezone drift (parse as UTC, render in UTC).
function fmtDate(key: string): string {
  const d = new Date(key + "T00:00:00.000Z");
  return d.toLocaleDateString("en-IN", {
    weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC",
  });
}

/** The page's main button, for the title row. */
export function AddHolidayButton({ year }: { year: number }) {
  return <HolidayDialog defaultYear={year} />;
}

export function HolidaysAdmin({ holidays, year }: { holidays: Holiday[]; year: number }) {
  const router = useRouter();
  const thisYear = new Date().getUTCFullYear();
  const years = Array.from({ length: 9 }, (_, i) => thisYear - 3 + i);
  // India's today as a yyyy-mm-dd key, to mark each holiday upcoming or past (the UTC day was still
  // yesterday until 5:30 am).
  const today = istDateKey(new Date());

  return (
    <SectionCard
      title="Public holidays"
      description={`${holidays.length} holiday${holidays.length === 1 ? "" : "s"} in ${year}. These dates are left out when leave days are counted. Add movable festivals and future years here.`}
      action={
        <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
          Year
          <select
            value={year}
            onChange={(e) => router.push(`/people/leave/holidays?year=${e.target.value}`)}
            className="h-10 rounded-[9px] border border-input bg-card px-2.5 text-[13px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-[38px]"
          >
            {years.map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </label>
      }
      flush
    >
      {holidays.length === 0 ? (
        <EmptyState
          icon={<CalendarDays />}
          title={`No holidays for ${year} yet`}
          description="Add them with Add holiday, so these days are not counted as leave."
        />
      ) : (
        <div className="divide-y divide-[color:var(--look-rule,var(--border))] border-t border-[color:var(--look-rule,var(--border))]">
          {holidays.map((h) => (
            <div key={h.id} className="flex items-center gap-[11px] px-[15px] py-[11px] sm:px-[22px]">
              <IconTile tone={h.date >= today ? "blue" : "grey"}><CalendarDays /></IconTile>
              <div className="min-w-0 flex-1">
                <span className={`${LOOK_ROW_NAME} truncate`}>{h.name}</span>
                <span className={LOOK_ROW_SUB}>{fmtDate(h.date)}</span>
              </div>
              <Badge variant={h.date >= today ? "blue" : "grey"} dot className="hidden sm:inline-flex">
                {h.date === today ? "Today" : h.date > today ? "Upcoming" : "Past"}
              </Badge>
              <HolidayDialog existing={h} defaultYear={year} />
              <DeleteHolidayButton id={h.id} name={h.name} />
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

function HolidayDialog({ existing, defaultYear }: { existing?: Holiday; defaultYear: number }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [name, setName] = React.useState(existing?.name ?? "");
  const [date, setDate] = React.useState(existing?.date ?? `${defaultYear}-01-01`);

  // Reset fields when the dialog is (re)opened.
  React.useEffect(() => {
    if (open) {
      setName(existing?.name ?? "");
      setDate(existing?.date ?? `${defaultYear}-01-01`);
      setError(null);
    }
  }, [open, existing, defaultYear]);

  async function save() {
    setError(null);
    if (!name.trim()) { setError("Name is required."); return; }
    if (!date) { setError("Date is required."); return; }
    setSaving(true);
    const res = await upsertHoliday({ id: existing?.id, date, name });
    setSaving(false);
    if (!res.success) { setError(res.error); return; }
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {existing
          ? <Button variant="ghost" size="icon" className="size-10 text-muted-foreground sm:size-8" aria-label={`Edit ${existing.name}`}><Pencil className="size-4" /></Button>
          : <Button className="gap-1.5"><Plus className="size-4" /> Add holiday</Button>}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{existing ? "Edit holiday" : "New holiday"}</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5">
            <Label className="text-detail">Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Deepavali" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Date</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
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

function DeleteHolidayButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function confirm() {
    setError(null);
    setBusy(true);
    const res = await deleteHoliday(id);
    setBusy(false);
    if (!res.success) { setError(res.error); return; }
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" className="size-10 text-muted-foreground hover:text-destructive sm:size-8" aria-label={`Delete ${name}`}>
          <Trash2 className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Delete holiday?</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">
          Remove <span className="font-medium text-foreground">{name}</span> from the holiday calendar? Leave already applied is not recalculated.
        </p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          <Button variant="destructive" onClick={confirm} disabled={busy} className="gap-1.5">
            {busy && <Loader2 className="size-4 animate-spin" />} Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
