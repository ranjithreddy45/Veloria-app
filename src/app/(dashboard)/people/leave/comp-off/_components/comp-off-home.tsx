"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Loader2, CalendarOff, CalendarCheck2, Gift } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { StatusPill } from "@/components/shared/status-pill";
import { formatDate } from "@/lib/utils";
import { grantCompOff, redeemCompOff } from "@/actions/hr-compoff.actions";
import { LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, ListBody, ListCard, ListTab, ListTabs, SectionCard } from "@/components/ui/list-card";

type CompOffStatus = "AVAILABLE" | "USED" | "EXPIRED";

interface MyItem {
  id: string; workedDate: string; days: number; reason: string | null;
  expiryDate: string | null; status: CompOffStatus; createdAt: string; redeemable: boolean;
}
interface MyData {
  linked: boolean; employeeId?: string;
  items?: MyItem[];
  counts?: { available: number; used: number; expired: number };
}
interface EmpLite { id: string; empCode: string; firstName: string; lastName: string }
interface AdminRow {
  id: string; employee: { id: string; name: string; empCode: string };
  workedDate: string; days: number; reason: string | null; expiryDate: string | null; status: CompOffStatus;
}
interface AdminData { canManage: boolean; employees: EmpLite[]; rows: AdminRow[] }

const STATUS_HUE: Record<CompOffStatus, "emerald" | "slate" | "red"> = {
  AVAILABLE: "emerald",
  USED: "slate",
  EXPIRED: "red",
};
const STATUS_LABEL: Record<CompOffStatus, string> = {
  AVAILABLE: "Available",
  USED: "Used",
  EXPIRED: "Expired",
};

export function CompOffHome({
  mine, admin, canManage,
}: {
  mine: MyData | null; admin: AdminData | null; canManage: boolean;
}) {
  const counts = mine?.counts ?? { available: 0, used: 0, expired: 0 };
  const [tab, setTab] = React.useState<"ALL" | CompOffStatus>("ALL");
  const rows = admin?.rows ?? [];
  const count = (st: CompOffStatus) => rows.filter((r) => r.status === st).length;
  const shown = tab === "ALL" ? rows : rows.filter((r) => r.status === tab);

  return (
    <div className="space-y-6">
      {/* My balance */}
      <MetricStrip>
        <StatTile label="Available" value={counts.available} sub="Days you can take off" />
        <StatTile label="Used" value={counts.used} sub="Already taken" />
        <StatTile label="Expired" value={counts.expired} sub="Not taken in time" />
      </MetricStrip>

      {/* My comp-offs */}
      <SectionCard title="My comp-offs" flush>
        {mine && mine.linked === false ? (
          <EmptyState
            icon={<CalendarOff />}
            title="No employee record linked"
            description="Your login is not linked to an employee record yet, so there is no comp-off balance to show. Ask HR to link it."
          />
        ) : !mine || !mine.items || mine.items.length === 0 ? (
          <EmptyState
            icon={<CalendarOff />}
            title="No comp-offs yet"
            description="HR grants one when you work on a holiday or a weekend. It then shows here for you to use."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Worked on</TableHead>
                <TableHead className="text-right">Days</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>Status</TableHead>
                <TableHead><span className="sr-only">Use</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mine.items.map((r) => (
                <TableRow key={r.id}>
                  <TableCell><b>{formatDate(r.workedDate)}</b></TableCell>
                  <TableCell className="text-right tabular-nums">{r.days}</TableCell>
                  <TableCell>{r.reason || "—"}</TableCell>
                  <TableCell>{r.expiryDate ? formatDate(r.expiryDate) : "—"}</TableCell>
                  <TableCell><StatusPill label={STATUS_LABEL[r.status]} hue={STATUS_HUE[r.status]} size="xs" /></TableCell>
                  <TableCell>{r.redeemable && <RedeemButton id={r.id} />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SectionCard>

      {/* HR grant history */}
      {canManage && admin && (
        <ListCard>
          <h2 className={`${LOOK_CARD_TITLE} px-[15px] pt-[15px] sm:px-[22px] sm:pt-[18px]`}>Grant history, all employees</h2>
          <ListTabs label="Granted comp-offs by status">
            <ListTab active={tab === "ALL"} onClick={() => setTab("ALL")} count={rows.length}>All</ListTab>
            <ListTab active={tab === "AVAILABLE"} onClick={() => setTab("AVAILABLE")} count={count("AVAILABLE")}>Available</ListTab>
            <ListTab active={tab === "USED"} onClick={() => setTab("USED")} count={count("USED")}>Used</ListTab>
            <ListTab active={tab === "EXPIRED"} onClick={() => setTab("EXPIRED")} count={count("EXPIRED")}>Expired</ListTab>
          </ListTabs>
          <ListBody>
            {shown.length === 0 ? (
              <EmptyState
                icon={<Gift />}
                title={rows.length === 0 ? "No comp-offs granted yet" : "None with this status"}
                description={rows.length === 0
                  ? "Use Grant comp-off when someone works on a holiday or a weekend."
                  : "Pick another tab to see the other comp-offs."}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead>Worked on</TableHead>
                    <TableHead className="text-right">Days</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead>Expires</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead><span className="sr-only">Mark used</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <RowTitle lead={<Face name={r.employee.name} seed={r.employee.empCode} />} sub={<span className="numeric">{r.employee.empCode}</span>}>{r.employee.name}</RowTitle>
                      </TableCell>
                      <TableCell>{formatDate(r.workedDate)}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.days}</TableCell>
                      <TableCell>{r.reason || "—"}</TableCell>
                      <TableCell>{r.expiryDate ? formatDate(r.expiryDate) : "—"}</TableCell>
                      <TableCell><StatusPill label={STATUS_LABEL[r.status]} hue={STATUS_HUE[r.status]} size="xs" /></TableCell>
                      <TableCell>{r.status === "AVAILABLE" && <RedeemButton id={r.id} label="Mark used" />}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </ListBody>
        </ListCard>
      )}
    </div>
  );
}

function RedeemButton({ id, label = "Use" }: { id: string; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="outline" size="sm" className="h-10 gap-1 sm:h-8"
        disabled={busy}
        onClick={async () => {
          setBusy(true); setError(null);
          const res = await redeemCompOff(id);
          setBusy(false);
          if (!res.success) { setError(res.error); return; }
          router.refresh();
        }}
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <CalendarCheck2 className="size-3.5" />} {label}
      </Button>
      {error && <span className="text-meta text-destructive">{error}</span>}
    </div>
  );
}

export function GrantDialog({ employees }: { employees: EmpLite[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [employeeId, setEmployeeId] = React.useState("");
  const [workedDate, setWorkedDate] = React.useState("");
  const [expiryDate, setExpiryDate] = React.useState("");
  const [reason, setReason] = React.useState("");

  async function submit() {
    setError(null);
    if (!employeeId) { setError("Pick an employee."); return; }
    if (!workedDate) { setError("Pick the worked date."); return; }
    setSaving(true);
    const res = await grantCompOff({
      employeeId, workedDate,
      expiryDate: expiryDate || undefined,
      reason: reason || undefined,
    });
    setSaving(false);
    if (!res.success) { setError(res.error); return; }
    setOpen(false);
    setEmployeeId(""); setWorkedDate(""); setExpiryDate(""); setReason("");
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="gap-1.5"><Plus className="size-4" /> Grant comp-off</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Grant comp-off</DialogTitle>
          <DialogDescription>Bank a comp-off day for an employee who worked a holiday or weekend. Defaults to a 90-day validity.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5">
            <Label className="text-detail">Employee</Label>
            <Select value={employeeId} onValueChange={setEmployeeId}>
              <SelectTrigger><SelectValue placeholder="Select employee" /></SelectTrigger>
              <SelectContent>
                {employees.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.firstName} {e.lastName} · {e.empCode}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-detail">Worked date</Label>
              <Input type="date" value={workedDate} onChange={(e) => setWorkedDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-detail">Expires (optional)</Label>
              <Input type="date" value={expiryDate} min={workedDate} onChange={(e) => setExpiryDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Reason (optional)</Label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Diwali event coverage, weekend go-live…" />
          </div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving} className="gap-1.5">
            {saving && <Loader2 className="size-4 animate-spin" />} Grant
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
