"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, TrophyIcon } from "lucide-react";
import { toast } from "sonner";

import { setLeadClosedOn } from "@/actions/lead.actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CLOSED_FROM_LABEL, type ClosedFrom } from "@/lib/crm/closed-day";
import { istDayKey } from "@/lib/crm/ist-month";
import { formatIstDate } from "@/lib/crm/follow-up-time";

/** The day a Won lead closed, how it is known, and the way to correct it. */
export function ClosingDay({ leadId, at, from, canChange }: { leadId: string; at: string | null; from: ClosedFrom | null; canChange: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [day, setDay] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  async function save(next: string | null) {
    setSaving(true);
    try {
      const r = await setLeadClosedOn(leadId, next);
      if (!r.success) return void toast.error(r.error);
      toast.success("Closing day saved");
      setOpen(false);
      router.refresh();
    } catch {
      toast.error("This could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body sm:text-copy">
      <TrophyIcon className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
      <span className="font-medium">{at ? `Closed on ${formatIstDate(new Date(at))}` : "Closing day not known"}</span>
      {from && <span className="text-muted-foreground">({CLOSED_FROM_LABEL[from]})</span>}
      {canChange && (
        <Popover
          open={open}
          onOpenChange={(o) => {
            if (o) setDay(at ? istDayKey(at) : "");
            setOpen(o);
          }}
        >
          <PopoverTrigger asChild>
            <Button variant="link" size="sm" className="h-auto p-0">
              Change
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="closing-day">Which day did the customer confirm?</Label>
              <Input id="closing-day" type="date" max={istDayKey(new Date())} value={day} onChange={(e) => setDay(e.target.value)} />
              <p className="text-detail text-muted-foreground">The win counts in the month of this day.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={!day || saving} onClick={() => void save(day)}>
                {saving && <Loader2 className="size-4 animate-spin" />}
                Save
              </Button>
              {from === "entered" && (
                <Button size="sm" variant="outline" disabled={saving} onClick={() => void save(null)}>
                  Use the automatic day
                </Button>
              )}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
