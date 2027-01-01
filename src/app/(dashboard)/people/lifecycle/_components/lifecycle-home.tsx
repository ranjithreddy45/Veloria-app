"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { UserPlus, UserMinus, Loader2, PlaneTakeoff, PlaneLanding } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { TabsContent } from "@/components/ui/tabs";
import { RememberedTabs } from "@/components/view-memory/remembered-tabs";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { formatDate } from "@/lib/utils";
import { startOnboarding, startOffboarding } from "@/actions/hr-journey.actions";
import { Face, ListBody, ListCard, ListFooter, ListRow, ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";

interface EmpLite { id: string; firstName: string; lastName: string; empCode: string }
interface Journey {
  id: string; status: string; targetDate: string | null; total: number; done: number; pct: number;
  employee: { id: string; firstName: string; lastName: string; empCode: string; photoUrl: string | null; legalEntity: { shortCode: string | null; name: string } | null };
}

/** The page's main buttons, for the title row. */
export function LifecycleActions({ employees }: { employees: EmpLite[] }) {
  return (
    <>
      <StartOffboardingDialog employees={employees} />
      <StartOnboardingDialog employees={employees} />
    </>
  );
}

export function LifecycleHome({
  joining, exits,
}: {
  joining: Journey[]; exits: Journey[];
}) {
  return (
    <ListCard>
      <RememberedTabs name="lifecycle-home:tab" defaultValue="joining" values={["joining", "exits"]}>
        <ListTabsList>
          <ListTabsTrigger value="joining" icon={<PlaneLanding />} count={joining.filter((j) => j.status === "IN_PROGRESS").length}>Joining</ListTabsTrigger>
          <ListTabsTrigger value="exits" icon={<PlaneTakeoff />} count={exits.filter((j) => j.status === "IN_PROGRESS").length}>Exits</ListTabsTrigger>
        </ListTabsList>

        <TabsContent value="joining" className="mt-0">
          <ListBody>
            <JourneyList
              journeys={joining}
              icon={<PlaneLanding />}
              emptyTitle="No one is joining right now"
              emptyText="Start one with Start onboarding when a new hire is confirmed. It makes their first-day checklist."
            />
          </ListBody>
        </TabsContent>

        <TabsContent value="exits" className="mt-0">
          <ListBody>
            <JourneyList
              journeys={exits}
              icon={<PlaneTakeoff />}
              emptyTitle="No one is on notice"
              emptyText="Use Initiate exit when someone resigns. It makes the clearance checklist."
            />
          </ListBody>
        </TabsContent>
      </RememberedTabs>
      <ListFooter>
        <span>App access is switched on when a joining checklist is completed, and switched off when an exit is completed.</span>
      </ListFooter>
    </ListCard>
  );
}

function JourneyList({ journeys, icon, emptyTitle, emptyText }: { journeys: Journey[]; icon: React.ReactNode; emptyTitle: string; emptyText: string }) {
  if (journeys.length === 0) {
    return <EmptyState icon={icon} title={emptyTitle} description={emptyText} />;
  }
  return (
    <div>
      {journeys.map((j) => {
        const name = `${j.employee.firstName} ${j.employee.lastName}`;
        const initials = `${j.employee.firstName[0] ?? ""}${j.employee.lastName[0] ?? ""}`.toUpperCase();
        return (
          <ListRow
            key={j.id}
            href={`/people/lifecycle/${j.id}`}
            mark="chevron"
            lead={
              j.employee.photoUrl ? (
                <Avatar size="sm">
                  <AvatarImage src={j.employee.photoUrl} alt="" />
                  <AvatarFallback className="bg-primary/10 text-meta font-semibold text-primary">{initials}</AvatarFallback>
                </Avatar>
              ) : (
                <Face name={name} seed={j.employee.empCode} />
              )
            }
            title={name}
            sub={
              <>
                {j.employee.empCode}
                {j.employee.legalEntity ? ` · ${j.employee.legalEntity.shortCode || j.employee.legalEntity.name}` : ""}
                {j.targetDate ? ` · ${formatDate(j.targetDate)}` : ""}
                {/* A phone has no room for the badge at the row's end. */}
                <span className="sm:hidden">{j.status === "COMPLETED" ? " · Done" : " · In progress"}</span>
              </>
            }
            end={
              <>
                <span className="hidden h-1.5 w-28 overflow-hidden rounded-full bg-muted sm:block" aria-hidden>
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${j.pct}%` }} />
                </span>
                <b className="w-10 text-right font-[620] tabular-nums text-foreground" aria-label={`${j.done} of ${j.total} tasks done`}>{j.done}/{j.total}</b>
                {j.status === "COMPLETED"
                  ? <Badge variant="teal" dot className="hidden sm:inline-flex">Done</Badge>
                  : <Badge variant="gold" dot className="hidden sm:inline-flex">In progress</Badge>}
              </>
            }
          />
        );
      })}
    </div>
  );
}

function StartOnboardingDialog({ employees }: { employees: EmpLite[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [employeeId, setEmployeeId] = React.useState("");
  const [joiningDate, setJoiningDate] = React.useState("");

  async function go() {
    setError(null);
    if (!employeeId) { setError("Pick an employee."); return; }
    setSaving(true);
    const res = await startOnboarding(employeeId, joiningDate || undefined);
    setSaving(false);
    if (!res.success) { setError(res.error); return; }
    setOpen(false);
    router.push(`/people/lifecycle/${res.data.id}`);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button className="gap-1.5"><UserPlus className="size-4" /> Start onboarding</Button></DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Start onboarding</DialogTitle>
          <DialogDescription>Creates a Day-1 checklist and moves the employee to Onboarding.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5"><Label className="text-detail">Employee</Label>
            <Select value={employeeId} onValueChange={setEmployeeId}>
              <SelectTrigger><SelectValue placeholder="Select employee" /></SelectTrigger>
              <SelectContent>
                {employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.firstName} {e.lastName} · {e.empCode}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label className="text-detail">Joining date</Label>
            <Input type="date" value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} /></div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button onClick={go} disabled={saving} className="gap-1.5">{saving && <Loader2 className="size-4 animate-spin" />} Start</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StartOffboardingDialog({ employees }: { employees: EmpLite[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [employeeId, setEmployeeId] = React.useState("");
  const [lastDay, setLastDay] = React.useState("");
  const [reason, setReason] = React.useState("");

  async function go() {
    setError(null);
    if (!employeeId) { setError("Pick an employee."); return; }
    if (!lastDay) { setError("Set the last working day."); return; }
    setSaving(true);
    const res = await startOffboarding(employeeId, lastDay, reason || undefined);
    setSaving(false);
    if (!res.success) { setError(res.error); return; }
    setOpen(false);
    router.push(`/people/lifecycle/${res.data.id}`);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" className="gap-1.5"><UserMinus className="size-4" /> Initiate exit</Button></DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Initiate exit</DialogTitle>
          <DialogDescription>Creates a clearance checklist. Access is revoked when the journey is completed.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5"><Label className="text-detail">Employee</Label>
            <Select value={employeeId} onValueChange={setEmployeeId}>
              <SelectTrigger><SelectValue placeholder="Select employee" /></SelectTrigger>
              <SelectContent>
                {employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.firstName} {e.lastName} · {e.empCode}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label className="text-detail">Last working day</Label>
            <Input type="date" value={lastDay} onChange={(e) => setLastDay(e.target.value)} /></div>
          <div className="space-y-1.5"><Label className="text-detail">Reason (optional)</Label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Resignation, end of contract…" /></div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button onClick={go} disabled={saving} className="gap-1.5">{saving && <Loader2 className="size-4 animate-spin" />} Initiate</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
