"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { getLeadSetup, saveLeadRules, saveSalesHead, saveSalesTargets, type LeadSetup } from "@/actions/lead-setup.actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { sameRules, type LeadRuleSet } from "@/lib/crm/lead-rules";
import { formatINR } from "@/lib/utils";

/** Stale and Good fit rules, and each person's monthly target. */
export function LeadSetupDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Rules and targets</DialogTitle>
          <DialogDescription>Changes apply to everyone as soon as you save.</DialogDescription>
        </DialogHeader>
        {open && <Setup onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Setup({ onDone }: { onDone: () => void }) {
  const [setup, setSetup] = React.useState<LeadSetup | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    getLeadSetup()
      .then((r) => {
        if (!live) return;
        if (r.success) setSetup(r.data);
        else setError(r.error);
      })
      .catch(() => live && setError("The rules could not be loaded. Close this and try again."));
    return () => {
      live = false;
    };
  }, []);
  if (error) return <p className="text-body text-destructive">{error}</p>;
  if (!setup) {
    return (
      <p className="flex items-center gap-2 text-body text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Loading
      </p>
    );
  }
  return <SetupForm setup={setup} onDone={onDone} />;
}

const NOBODY = "none";

function SetupForm({ setup, onDone }: { setup: LeadSetup; onDone: () => void }) {
  const router = useRouter();
  const [saving, setSaving] = React.useState(false);
  const [newHours, setNewHours] = React.useState(String(setup.rules.staleNewHours));
  const [openDays, setOpenDays] = React.useState(String(setup.rules.staleOpenDays));
  const [minGuests, setMinGuests] = React.useState(String(setup.rules.minGuests));
  const [venues, setVenues] = React.useState<Record<string, string>>(
    Object.fromEntries(Object.entries(setup.rules.byVenue).map(([id, n]) => [id, String(n)])),
  );
  const [targets, setTargets] = React.useState<Record<string, { bookings: string; value: string; achieved: string }>>(
    Object.fromEntries(setup.people.map((p) => [p.id, { bookings: p.bookings ? String(p.bookings) : "", value: p.value ? String(p.value) : "", achieved: p.achieved === null ? "" : String(p.achieved) }])),
  );

  const [head, setHead] = React.useState(setup.salesHeadId ?? NOBODY);

  const teamTotal = Object.values(targets).reduce((n, t) => n + (Number(t.value) || 0), 0);

  async function save() {
    const changed = setup.people
      .map((p) => ({ userId: p.id, bookings: Number(targets[p.id].bookings || 0), value: Number(targets[p.id].value || 0), achieved: targets[p.id].achieved.trim() ? Number(targets[p.id].achieved) : null }))
      .filter((t, i) => t.bookings !== setup.people[i].bookings || t.value !== setup.people[i].value || t.achieved !== setup.people[i].achieved);
    const rules: LeadRuleSet = {
      staleNewHours: Number(newHours),
      staleOpenDays: Number(openDays),
      minGuests: Number(minGuests),
      byVenue: Object.fromEntries(Object.entries(venues).filter(([, v]) => v.trim()).map(([id, v]) => [id, Number(v)])),
    };
    // Only what was changed here is sent, so a target saved late does not undo
    // the rules somebody else saved meanwhile.
    const newRules = !sameRules(rules, setup.rules);
    setSaving(true);
    try {
      if (newRules) {
        const r = await saveLeadRules(rules);
        if (!r.success) return void toast.error(r.error);
      }
      if (changed.length) {
        const t = await saveSalesTargets(changed);
        if (!t.success) return void toast.error(t.error, newRules ? { description: "The rules were saved; the targets were not." } : undefined);
      }
      if (head !== (setup.salesHeadId ?? NOBODY)) {
        const h = await saveSalesHead(head === NOBODY ? null : head);
        if (!h.success) return void toast.error(h.error);
      }
      toast.success("Rules and targets saved");
      onDone();
      router.refresh();
    } catch {
      toast.error("This could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  const number = (label: string, value: string, set: (v: string) => void, placeholder?: string, className = "w-24") => (
    <Input type="number" inputMode="numeric" min={0} value={value} onChange={(e) => set(e.target.value)} placeholder={placeholder} aria-label={label} className={className} />
  );

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset className="space-y-2">
        <legend className="text-copy font-semibold">Flag a lead as Stale</legend>
        <p className="flex flex-wrap items-center gap-2 text-body">New lead: nothing for {number("Hours for a new lead", newHours, setNewHours)} hours</p>
        <p className="flex flex-wrap items-center gap-2 text-body">Other open leads: nothing for {number("Days for an open lead", openDays, setOpenDays)} days</p>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-copy font-semibold">Flag a lead as Good fit</legend>
        <p className="flex flex-wrap items-center gap-2 text-body">A real event date and at least {number("Guests needed", minGuests, setMinGuests)} guests</p>
        <details>
          <summary className="cursor-pointer py-1 text-body text-primary">Different number for a property</summary>
          <ul className="mt-2 space-y-1.5">
            {setup.venues.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-3 text-body">
                <span className="min-w-0">{v.name}</span>
                {number(`Guests needed at ${v.name}`, venues[v.id] ?? "", (n) => setVenues({ ...venues, [v.id]: n }), minGuests)}
              </li>
            ))}
          </ul>
        </details>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-copy font-semibold">Monthly targets</legend>
        <div className="flex flex-wrap items-center gap-2 pb-1 text-body">
          <span id="sales-head-label">Head of Sales, accountable for the team&apos;s total</span>
          <Select value={head} onValueChange={setHead}>
            <SelectTrigger aria-labelledby="sales-head-label" className="w-60 max-w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NOBODY}>Nobody chosen</SelectItem>
              {setup.heads.map((u) => (
                <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {head !== NOBODY && teamTotal > 0 && (
            <span className="w-full text-detail text-muted-foreground">Their target is the team&apos;s: {formatINR(teamTotal)}, the total of the targets below.</span>
          )}
        </div>
        <p className="text-detail text-muted-foreground">Targets stay until you change them. Achieved is for this month only: leave it empty to count the bookings sold this month, each lead once in the month of its first advance. If you type an amount, bookings sold after that are added to it. GST is never counted, so type amounts without GST.</p>
        <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-2 sm:grid-cols-[minmax(0,1fr)_5rem_8rem_8rem] sm:gap-x-2 gap-y-1.5 text-body">
          <span className="hidden text-detail text-muted-foreground sm:block">Person</span>
          <span className="text-detail text-muted-foreground">Bookings</span>
          <span className="text-detail text-muted-foreground">Target (₹)</span>
          <span className="text-detail text-muted-foreground">Achieved (₹)</span>
          {setup.people.map((p) => (
            <React.Fragment key={p.id}>
              <span className="col-span-3 min-w-0 truncate pt-1 sm:col-span-1 sm:pt-0" title={p.name}>{p.name}</span>
              {number(`Bookings target for ${p.name}`, targets[p.id].bookings, (n) => setTargets({ ...targets, [p.id]: { ...targets[p.id], bookings: n } }), "–", "w-full")}
              {number(`Value target for ${p.name}`, targets[p.id].value, (n) => setTargets({ ...targets, [p.id]: { ...targets[p.id], value: n } }), "–", "w-full")}
              {number(`Achieved this month by ${p.name}`, targets[p.id].achieved, (n) => setTargets({ ...targets, [p.id]: { ...targets[p.id], achieved: n } }), "Auto", "w-full")}
            </React.Fragment>
          ))}
        </div>
      </fieldset>

      <Button type="submit" className="h-11 w-full" disabled={saving}>
        {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
        Save
      </Button>
    </form>
  );
}
