"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Users } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { setLeadSalesTeam } from "@/actions/lead.actions";
import { SALES_TEAMS, UNSORTED, salesTeamLabel } from "@/lib/crm/sales-team";

// Which sales team's CRM this lead sits in. Moving it is logged, and from then
// on the event type never re-sorts it.
export function LeadTeamSelect({ leadId, currentTeam }: { leadId: string; currentTeam: string | null }) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const value = currentTeam ?? UNSORTED;

  async function onChange(next: string) {
    if (next === value) return;
    setPending(true);
    try {
      const team = next === UNSORTED ? null : next;
      const res = await setLeadSalesTeam(leadId, team);
      if (res.success) {
        toast.success(team ? `Moved to the ${salesTeamLabel(team)} team` : "Moved to Unsorted");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Failed to move the lead");
    } finally {
      setPending(false);
    }
  }

  // A property of the lead, so it is drawn like the follow-up / owner / area
  // fields beside it: icon, small label, full-width select.
  return (
    <div className="flex items-start gap-3">
      <Users className="mt-2 size-4 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-detail text-muted-foreground">Sales team</p>
        <Select value={value} onValueChange={onChange} disabled={pending}>
          <SelectTrigger className="mt-1 h-8 w-full" aria-label="Sales team">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SALES_TEAMS.map((t) => (
              <SelectItem key={t.key} value={t.key}>
                {t.label} team
              </SelectItem>
            ))}
            <SelectItem value={UNSORTED}>Unsorted</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
