"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, UserRoundX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { reassignLeadsFromInactiveStaff } from "@/actions/stranded-leads.actions";

// ============================================================
// The Leads page's slim, one-line version of StrandedLeadsCard
// (src/components/crm/stranded-leads-card.tsx). Same sentence, same names, same
// "Move leads" dialog and the same server action (reassignLeadsFromInactiveStaff)
// — only the shell is a slim amber bar instead of a ~110px card, so the leads
// themselves start on the first screen. The whole bar opens the dialog.
//
// A local copy rather than a variant prop because the card is shared with
// Settings → Users, which keeps the full card exactly as it is. If the dialog's
// behaviour ever changes, change both.
// ============================================================

interface Owner {
  userId: string;
  name: string | null;
  email: string;
  openLeads: number;
}
interface Destination {
  id: string;
  name: string | null;
  role: string;
  salesTeam: string | null;
}

const ROLE_LABEL: Record<string, string> = {
  CUSTOMER_RELATIONSHIP_MANAGER: "Relationship Mgr",
  SALES_EXEC: "Sales Exec",
  SALES_HEAD: "Sales Head",
  EVENT_COORDINATOR: "Event Coordinator",
  ADMIN: "Admin",
  SUPER_ADMIN: "Super Admin",
};

export function StrandedLeadsBanner({
  owners,
  destinations,
}: {
  owners: Owner[];
  destinations: Destination[];
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set(owners.map((o) => o.userId)));
  const [mode, setMode] = React.useState<"person" | "team">("person");
  const [toUserId, setToUserId] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const total = owners.reduce((s, o) => s + o.openLeads, 0);
  const chosenCount = owners.filter((o) => selected.has(o.userId)).reduce((s, o) => s + o.openLeads, 0);
  const teamMembers = destinations.filter((d) => d.salesTeam).length;

  React.useEffect(() => {
    setSelected(new Set(owners.map((o) => o.userId)));
  }, [owners]);

  if (owners.length === 0) return null;

  const headline = total === 1 ? "1 lead needs an owner" : `${total} leads need an owner`;
  const detail = `Still with people who have left: ${owners
    .slice(0, 4)
    .map((o) => `${o.name ?? o.email} (${o.openLeads})`)
    .join(", ")}${owners.length > 4 ? ` and ${owners.length - 4} more` : ""}. Nobody is reminded about them and nobody calls.`;

  function toggle(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function submit() {
    if (selected.size === 0 || !toUserId) return;
    setSaving(true);
    try {
      const res = await reassignLeadsFromInactiveStaff({ fromUserIds: [...selected], mode, toUserId });
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      const { moved, byAssignee } = res.data;
      const who = byAssignee.map((b) => `${b.name ?? "someone"} ${b.count}`).join(", ");
      toast.success(moved === 1 ? `1 lead moved (${who})` : `${moved} leads moved (${who})`);
      setOpen(false);
      router.refresh();
    } catch {
      toast.error("Could not move the leads. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        title={`${headline}. ${detail}`}
        className="flex min-h-10 w-full items-center gap-2 rounded-[10px] bg-[#fff4df] px-3.5 py-2 text-left text-[12px] text-[#794718] transition-colors hover:bg-[#ffecc8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-[#3a2c18] dark:text-[#f1cf98] dark:hover:bg-[#46361f]"
      >
        <UserRoundX className="size-4 shrink-0" aria-hidden />
        <span className="shrink-0 font-semibold">{headline}</span>
        {/* The names are in the dialog too, so a narrow screen can leave them out. */}
        <span className="min-w-0 truncate opacity-85 max-md:hidden">{detail}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2 font-bold">
          Reassign
          <ArrowRight className="size-3.5" aria-hidden />
        </span>
      </button>

      <Dialog open={open} onOpenChange={(v) => !saving && setOpen(v)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Move leads from people who have left</DialogTitle>
            <DialogDescription>
              Nobody is reminded about these leads and nobody calls. Their open tasks and deals on these leads move too. The new owners are notified once, with the
              full list. Won and lost leads stay where they are.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5">
            <div className="space-y-2">
              <p className="text-sm font-medium">Whose leads</p>
              <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                {owners.map((o) => (
                  <label key={o.userId} className="flex cursor-pointer items-center gap-3 text-sm">
                    <Checkbox checked={selected.has(o.userId)} onCheckedChange={(v) => toggle(o.userId, v === true)} />
                    <span className="flex-1">{o.name ?? o.email}</span>
                    <span className="text-muted-foreground tabular-nums">{o.openLeads}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">How</p>
              <RadioGroup value={mode} onValueChange={(v) => setMode(v as "person" | "team")} className="gap-2">
                <label className="flex cursor-pointer items-start gap-3 text-sm">
                  <RadioGroupItem value="person" className="mt-0.5" />
                  <span>All to one person</span>
                </label>
                <label className="flex cursor-pointer items-start gap-3 text-sm">
                  <RadioGroupItem value="team" className="mt-0.5" disabled={teamMembers === 0} />
                  <span>
                    Share across each lead&apos;s sales team, in turn
                    <span className="text-muted-foreground block">
                      {teamMembers === 0
                        ? "Nobody is on a Wedding, Corporate or Social team yet (Settings → Sales teams)."
                        : "Leads whose team has nobody on it go to the person below."}
                    </span>
                  </span>
                </label>
              </RadioGroup>
            </div>

            <div className="space-y-2">
              <Label>{mode === "person" ? "Give them to" : "Anything left over goes to"}</Label>
              <Select value={toUserId} onValueChange={setToUserId}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose a person" />
                </SelectTrigger>
                <SelectContent>
                  {destinations.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name ?? "Unnamed"} · {ROLE_LABEL[d.role] ?? d.role}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={saving || selected.size === 0 || !toUserId}>
              {saving ? "Moving…" : chosenCount === 1 ? "Move 1 lead" : `Move ${chosenCount} leads`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
