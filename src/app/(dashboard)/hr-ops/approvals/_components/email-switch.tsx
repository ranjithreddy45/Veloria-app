"use client";

import * as React from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { setMyHrOpsEmail } from "@/actions/hr-ops-followup.actions";

/** Email on/off for yourself. In-app entries and escalations always arrive (spec 2.4). */
export function EmailSwitch({ initial }: { initial: boolean }) {
  const [on, setOn] = React.useState(initial);
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Switch id="hrops-email" checked={on} onCheckedChange={async (v) => {
          setOn(v);
          const r = await setMyHrOpsEmail(v);
          if (!r.success) { setOn(!v); toast.error(r.error); } else toast.success(v ? "Email on." : "Email off.");
        }} />
        <Label htmlFor="hrops-email" className="text-body">Also email me reminders</Label>
      </div>
      <p className="text-detail text-muted-foreground">The bell in the app always shows them. Escalations reach you by every channel, whatever you choose here.</p>
    </div>
  );
}
