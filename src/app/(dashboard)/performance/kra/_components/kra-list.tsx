"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, Trophy } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Face, SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatTile } from "@/components/ui/stat-tile";
import { StatusPill } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import {
  KRA_ROLES,
  KRA_ROLE_LABEL,
  type KraRole,
} from "@/lib/kra/templates";
import {
  getKraEmployees,
  generateKraScorecard,
} from "@/actions/kra.actions";
import {
  fmtPeriod,
  gradeHue,
  statusHue,
  STATUS_LABEL,
} from "./kra-format";

export interface KraScorecardRow {
  id: string;
  employeeId: string;
  employeeName: string | null;
  role: string;
  period: string;
  rampMonth: number;
  status: "DRAFT" | "SUBMITTED" | "ACKNOWLEDGED";
  totalScore: number;
  totalMax: number;
  gatePassed: boolean;
  band: string | null;
  finalPayoutPct: number;
}

function roleLabel(role: string): string {
  return KRA_ROLE_LABEL[role as KraRole] ?? role;
}

function currentPeriod(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function KraList({
  scorecards,
  isManager,
}: {
  scorecards: KraScorecardRow[];
  isManager: boolean;
  currentUserId: string;
}) {
  const total = scorecards.length;
  const passed = scorecards.filter((s) => s.gatePassed).length;
  const acknowledged = scorecards.filter((s) => s.status === "ACKNOWLEDGED").length;
  const avgScore =
    total > 0 ? Math.round(scorecards.reduce((a, s) => a + s.totalScore, 0) / total) : 0;

  return (
    <div className="flex flex-col gap-5">
      <MetricStrip>
        <StatTile label="Scorecards" value={total} sub="All months" />
        <StatTile label="Average score" value={`${avgScore}/100`} pct={avgScore} accent="brand" sub="Across all scorecards" />
        <StatTile label="Gate passed" value={`${passed}/${total || 0}`} sub="Cleared the incentive gate" />
        <StatTile label="Acknowledged" value={acknowledged} sub="Signed off by the employee" />
      </MetricStrip>

      <SectionCard title="All scorecards" action={isManager ? <GenerateDialog /> : undefined} flush>
        {total === 0 ? (
          <EmptyState
            icon={<Trophy className="size-6" />}
            title="No scorecards yet"
            description={
              isManager
                ? "Generate a monthly scorecard for a sales rep to get started."
                : "Your manager hasn't published a scorecard for you yet."
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Period</TableHead>
                <TableHead>Score</TableHead>
                <TableHead>Incentive gate</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Payout</TableHead>
                <TableHead className="w-[34px]">
                  <span className="sr-only">Open</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {scorecards.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <RowTitle
                      lead={<Face name={s.employeeName} seed={s.employeeId} />}
                      sub={roleLabel(s.role)}
                      href={`/performance/kra/${s.id}`}
                    >
                      {s.employeeName ?? "—"}
                    </RowTitle>
                  </TableCell>
                  <TableCell>{fmtPeriod(s.period)}</TableCell>
                  <TableCell>
                    <span className="inline-flex items-center gap-2">
                      <b className="tabular-nums">
                        {s.totalScore}/{s.totalMax}
                      </b>
                      <StatusPill label={s.band ?? "—"} hue={gradeHue(s.band)} size="xs" noDot />
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={s.gatePassed ? "teal" : "red"} dot>
                      {s.gatePassed ? "Eligible" : "Not eligible"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <StatusPill label={STATUS_LABEL[s.status] ?? s.status} hue={statusHue(s.status)} size="xs" />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <b>{Math.round(s.finalPayoutPct * 1000) / 10}%</b>
                  </TableCell>
                  <TableRowChevron href={`/performance/kra/${s.id}`} label={`Open ${s.employeeName ?? "scorecard"}, ${fmtPeriod(s.period)}`} />
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SectionCard>
    </div>
  );
}

function GenerateDialog() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [employees, setEmployees] = React.useState<{ id: string; name: string; role: string }[]>([]);
  const [loadingEmp, setLoadingEmp] = React.useState(false);
  const [employeeId, setEmployeeId] = React.useState("");
  const [role, setRole] = React.useState<KraRole>("CORPORATE_SALES");
  const [period, setPeriod] = React.useState(currentPeriod());
  const [rampMonth, setRampMonth] = React.useState("3");
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open || employees.length > 0) return;
    setLoadingEmp(true);
    getKraEmployees()
      .then((res) => {
        if (res.success) setEmployees(res.data);
        else toast.error(res.error);
      })
      .finally(() => setLoadingEmp(false));
  }, [open, employees.length]);

  async function handleGenerate() {
    if (!employeeId) {
      toast.error("Select an employee");
      return;
    }
    if (!/^\d{4}-\d{2}$/.test(period)) {
      toast.error("Period must be YYYY-MM");
      return;
    }
    setSubmitting(true);
    const res = await generateKraScorecard({
      employeeId,
      role,
      period,
      rampMonth: Number(rampMonth),
    });
    setSubmitting(false);
    if (res.success) {
      toast.success("Scorecard ready");
      setOpen(false);
      router.push(`/performance/kra/${res.data.id}`);
    } else {
      toast.error(res.error);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" /> Generate scorecard
      </Button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Generate KRA scorecard</DialogTitle>
          <DialogDescription>
            Pull this rep&apos;s CRM metrics into a monthly scorecard. New hires can be ramped.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-1">
          <div className="flex flex-col gap-1.5">
            <Label>Employee</Label>
            <Select value={employeeId} onValueChange={setEmployeeId} disabled={loadingEmp}>
              <SelectTrigger>
                <SelectValue placeholder={loadingEmp ? "Loading…" : "Select employee"} />
              </SelectTrigger>
              <SelectContent>
                {employees.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>KRA role / template</Label>
            <Select value={role} onValueChange={(v) => setRole(v as KraRole)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KRA_ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {KRA_ROLE_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="kra-period">Month</Label>
              <Input
                id="kra-period"
                type="month"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Ramp month</Label>
              <Select value={rampMonth} onValueChange={setRampMonth}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">Month 1 (ramp)</SelectItem>
                  <SelectItem value="2">Month 2 (ramp)</SelectItem>
                  <SelectItem value="3">Month 3+ (full)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={handleGenerate} disabled={submitting}>
            {submitting ? "Generating…" : "Generate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
