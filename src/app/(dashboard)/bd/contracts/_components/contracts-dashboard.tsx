"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, FileText } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile, ListBody, ListCard, ListSearch, ListTab, ListTabs, ListToolbar, SectionCard } from "@/components/ui/list-card";
import { StatTile } from "@/components/ui/stat-tile";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
import { StatusPill } from "@/components/shared/status-pill";
import {
  ACQ_CONTRACT_LIFECYCLE,
  ACQ_CONTRACT_LIFECYCLE_LABEL,
  ACQ_CONTRACT_PHASE_LABEL,
} from "@/lib/acq/constants";
import { createAcqContract } from "@/actions/acq-contract.actions";
import { parseRupeeAmount } from "@/lib/bd/parse-amount";
import { INDIA_TZ, istWallClock } from "@/lib/india-time";

export interface ContractRow {
  id: string;
  contractNumber?: string | null;
  title: string;
  propertyName: string;
  ownerName: string;
  status: string;
  phase: string;
  contractValue?: number | string | null;
  signByDate?: string | null;
}
export interface ContractStatsData {
  byStatus: Record<string, number>;
  upcomingValue: number;
  activeValue: number;
  terminatedGainLoss: number;
  upcomingSignings: { id: string; title: string; signByDate: string }[];
  activityByType: Record<string, number>;
}
export interface DealOption {
  id: string;
  name: string;
  propertyName: string;
  ownerName?: string;
  contractValue?: number | null;
  model?: string | null;
  baseFeePct?: number | null;
  incentivePct?: number | null;
  termYears?: number | null;
}

const STATUS_HUE: Record<string, "slate" | "blue" | "indigo" | "emerald" | "amber" | "rose"> = {
  DRAFT: "slate",
  APPROVED: "indigo",
  NEGOTIATED: "amber",
  SIGNED: "blue",
  ACTIVE: "emerald",
  TERMINATED: "rose",
};

function inr(n: number): string {
  if (n >= 1_00_00_000) return `₹${(n / 1_00_00_000).toFixed(2)} Cr`;
  if (n >= 1_00_000) return `₹${(n / 1_00_000).toFixed(1)} L`;
  if (n >= 1000) return `₹${(n / 1000).toFixed(0)}K`;
  return `₹${n.toLocaleString("en-IN")}`;
}
function fmtDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: INDIA_TZ });
}

export function ContractsDashboard({
  contracts,
  stats,
  deals,
  userRole,
}: {
  contracts: ContractRow[];
  stats: ContractStatsData | null;
  deals: DealOption[];
  userRole?: string;
}) {
  const [createOpen, setCreateOpen] = React.useState(false);
  const [filter, setFilter] = useRememberedState<string>("contracts-dashboard:status", "ALL", {
    accept: (v) => v === "ALL" || (ACQ_CONTRACT_LIFECYCLE as readonly string[]).includes(v),
  });
  const [q, setQ] = useRememberedState("contracts-dashboard:search", "");

  const filtered = React.useMemo(() => {
    const term = q.trim().toLowerCase();
    return contracts.filter((c) => {
      if (filter !== "ALL" && c.status !== filter) return false;
      if (!term) return true;
      return (
        c.title.toLowerCase().includes(term) ||
        c.propertyName.toLowerCase().includes(term) ||
        c.ownerName.toLowerCase().includes(term) ||
        (c.contractNumber ?? "").toLowerCase().includes(term)
      );
    });
  }, [contracts, filter, q]);

  const searching = q.trim().length > 0 || filter !== "ALL";

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <PageHeader title="Contracts" description="Move an acquisition agreement from drafting through approval and execution.">
        <button type="button" onClick={() => setCreateOpen(true)} className={LOOK_BUTTON_MAIN}>
          <Plus className="size-4" aria-hidden />
          New agreement
        </button>
      </PageHeader>

      {/* Headline figures: each its own thing, so a row of tiles. Compact rupee words ("₹1.25 Cr") fit two to a row on a phone. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <StatTile label="Active contract value" value={inr(stats?.activeValue ?? 0)} />
        <StatTile label="Upcoming value" value={inr(stats?.upcomingValue ?? 0)} />
        {/* A loss reads red, as it did before (the tile had a rose accent when the figure was below zero). */}
        <StatTile
          label="Terminated gain / loss"
          value={inr(stats?.terminatedGainLoss ?? 0)}
          className={(stats?.terminatedGainLoss ?? 0) < 0 ? "[&_[data-part=value]]:text-destructive" : undefined}
        />
        <StatTile label="Total contracts" value={contracts.length} />
      </div>

      <div className="grid grid-cols-1 items-start gap-4 sm:gap-5 lg:grid-cols-3">
        {/* The list: status tabs, search, then the agreements */}
        <ListCard className="lg:col-span-2">
          <ListTabs label="Contracts by status">
            <ListTab active={filter === "ALL"} count={contracts.length} onClick={() => setFilter("ALL")}>
              All
            </ListTab>
            {ACQ_CONTRACT_LIFECYCLE.map((s) => {
              const active = filter === s;
              return (
                // Tap a status to see only it; tap it again to see all.
                <ListTab key={s} active={active} count={stats?.byStatus[s] ?? 0} onClick={() => setFilter(active ? "ALL" : s)}>
                  {ACQ_CONTRACT_LIFECYCLE_LABEL[s]}
                </ListTab>
              );
            })}
          </ListTabs>
          <ListToolbar>
            <ListSearch value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search number, title, property, owner" aria-label="Search contracts" />
            <span className="ml-auto text-[12.5px] text-muted-foreground">
              {filtered.length.toLocaleString("en-IN")} {filtered.length === 1 ? "record" : "records"}
            </span>
          </ListToolbar>
          <ListBody>
            {filtered.length === 0 ? (
              <EmptyState
                icon={<FileText />}
                title={searching ? "No contract matches" : "No contracts yet"}
                description={searching ? "Clear the search or choose All to see every agreement." : "Start one from an agreed deal with New agreement."}
                action={
                  searching ? (
                    <button type="button" className={LOOK_BUTTON} onClick={() => { setQ(""); setFilter("ALL"); }}>
                      Show all contracts
                    </button>
                  ) : undefined
                }
                className="py-12"
              />
            ) : (
              <Table className="min-w-[680px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Agreement</TableHead>
                    <TableHead>Phase</TableHead>
                    <TableHead className="text-right">Value</TableHead>
                    <TableHead>Sign by</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-[34px]">
                      <span className="sr-only">Open</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <RowTitle
                          lead={<IconTile tone="purple"><FileText /></IconTile>}
                          sub={`${c.contractNumber ? `${c.contractNumber} · ` : ""}${c.propertyName} · ${c.ownerName}`}
                          href={`/bd/contracts/${c.id}`}
                        >
                          {c.title}
                        </RowTitle>
                      </TableCell>
                      <TableCell>{ACQ_CONTRACT_PHASE_LABEL[c.phase as keyof typeof ACQ_CONTRACT_PHASE_LABEL] ?? c.phase}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.contractValue ? <b>{inr(Number(c.contractValue))}</b> : "—"}</TableCell>
                      <TableCell>{fmtDate(c.signByDate)}</TableCell>
                      <TableCell>
                        <StatusPill label={ACQ_CONTRACT_LIFECYCLE_LABEL[c.status as keyof typeof ACQ_CONTRACT_LIFECYCLE_LABEL] ?? c.status} hue={STATUS_HUE[c.status] ?? "slate"} size="xs" />
                      </TableCell>
                      <TableRowChevron href={`/bd/contracts/${c.id}`} label={`Open ${c.title}`} />
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </ListBody>
        </ListCard>

        {/* Right column: signing calendar + activity */}
        <div className="flex flex-col gap-4 sm:gap-5">
          <SectionCard title="Signing calendar">
            <MonthCalendar signings={stats?.upcomingSignings ?? []} />
            <div className="mt-3 border-t border-[color:var(--look-rule,var(--border))] pt-2 text-[13px]">
              {stats && stats.upcomingSignings.length > 0 ? (
                stats.upcomingSignings.slice(0, 6).map((s) => (
                  <Link key={s.id} href={`/bd/contracts/${s.id}`} className="flex min-h-10 items-center justify-between rounded-[8px] px-1.5 hover:bg-[color:var(--look-hover,transparent)]">
                    <span className="truncate pr-2 font-[570] text-foreground">{s.title}</span>
                    <span className="shrink-0 text-[12px] text-muted-foreground">{fmtDate(s.signByDate)}</span>
                  </Link>
                ))
              ) : (
                <p className="py-1 text-muted-foreground">No upcoming signings. Set a target sign date on a contract to see it here.</p>
              )}
            </div>
          </SectionCard>
          <SectionCard title="Activity (90 days)">
            <div className="space-y-2 text-[13px]">
              {stats && Object.keys(stats.activityByType).length > 0 ? (
                Object.entries(stats.activityByType).map(([type, count]) => (
                  <div key={type} className="flex items-center justify-between gap-3">
                    <span className="capitalize text-muted-foreground">{type.replaceAll("_", " ").toLowerCase()}</span>
                    <b className="font-[650] tabular-nums text-foreground">{count}</b>
                  </div>
                ))
              ) : (
                <p className="text-muted-foreground">No activity yet.</p>
              )}
            </div>
          </SectionCard>
        </div>
      </div>

      <CreateContractDialog deals={deals} open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}

function MonthCalendar({ signings }: { signings: { id: string; title: string; signByDate: string }[] }) {
  const now = istWallClock(new Date());
  const year = now.getFullYear();
  const month = now.getMonth();
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const leading = first.getDay(); // 0=Sun
  const today = now.getDate();

  // Map day-of-month → signing count (only for the current month).
  const byDay = new Map<number, number>();
  for (const s of signings) {
    const d = istWallClock(s.signByDate);
    if (d.getFullYear() === year && d.getMonth() === month) {
      byDay.set(d.getDate(), (byDay.get(d.getDate()) ?? 0) + 1);
    }
  }

  const cells: (number | null)[] = [];
  for (let i = 0; i < leading; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  return (
    <div>
      <div className="pb-1.5 text-center text-detail font-medium text-foreground">
        {first.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-meta text-muted-foreground">
        {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (<div key={i} className="py-0.5">{d}</div>))}
        {cells.map((d, i) => {
          if (d === null) return <div key={i} />;
          const count = byDay.get(d) ?? 0;
          const isToday = d === today;
          return (
            <div
              key={i}
              className={`relative rounded py-1 text-meta ${count > 0 ? "bg-accent font-semibold text-primary" : isToday ? "bg-muted font-medium text-foreground" : "text-muted-foreground"}`}
              title={count > 0 ? `${count} signing${count > 1 ? "s" : ""}` : undefined}
            >
              {d}
              {count > 0 && <span className="absolute right-0.5 top-0.5 size-1 rounded-full bg-primary" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CreateContractDialog({ deals, open, onOpenChange }: { deals: DealOption[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [dealId, setDealId] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [ownerName, setOwnerName] = React.useState("");
  const [propertyName, setPropertyName] = React.useState("");
  const [ownerEmail, setOwnerEmail] = React.useState("");
  const [ownerPhone, setOwnerPhone] = React.useState("");
  const [contractValue, setContractValue] = React.useState("");
  const [signByDate, setSignByDate] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setDealId(""); setTitle(""); setOwnerName(""); setPropertyName("");
      setOwnerEmail(""); setOwnerPhone(""); setContractValue(""); setSignByDate("");
    }
  }, [open]);

  const selectedDeal = deals.find((d) => d.id === dealId);

  // Pre-fill the form from the chosen deal so known commercials aren't re-keyed
  // (audit O-1/O-2). Owner email/phone aren't carried on the deal, so they stay
  // manual. The user can still override any pre-filled value before creating.
  function selectDeal(id: string) {
    setDealId(id);
    const d = deals.find((x) => x.id === id);
    if (d) {
      setOwnerName(d.ownerName ?? "");
      setPropertyName(d.propertyName ?? "");
      setTitle(`Management Agreement — ${d.propertyName}`);
      setContractValue(d.contractValue != null ? String(d.contractValue) : "");
    }
  }

  async function create() {
    const value = parseRupeeAmount(contractValue);
    if (value !== undefined && Number.isNaN(value)) {
      toast.error("Contract value must be an amount in rupees, e.g. 1500000 or 15,00,000.");
      return;
    }
    setBusy(true);
    try {
      const res = await createAcqContract({
        dealId: dealId || undefined,
        title: title.trim() || undefined,
        ownerName: ownerName.trim() || undefined,
        propertyName: propertyName.trim() || undefined,
        ownerEmail: ownerEmail.trim() || undefined,
        ownerPhone: ownerPhone.trim() || undefined,
        contractValue: value,
        signByDate: signByDate || undefined,
      });
      if (!res.success) { toast.error(res.error); return; }
      toast.success("Contract created");
      onOpenChange(false);
      router.push(`/bd/contracts/${res.data.id}`);
    } catch {
      toast.error("Couldn't create — please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New contract</DialogTitle>
          <DialogDescription>Auto-fill from an agreed deal, or enter the details manually.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>From deal (auto-populate)</Label>
            <Select value={dealId || undefined} onValueChange={selectDeal}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Select an agreed deal (optional)…" /></SelectTrigger>
              <SelectContent>
                {deals.length === 0 ? (
                  <div className="px-2 py-1.5 text-detail text-muted-foreground">No agreed deals yet.</div>
                ) : (
                  deals.map((d) => (<SelectItem key={d.id} value={d.id}>{d.propertyName} — {d.name}</SelectItem>))
                )}
              </SelectContent>
            </Select>
            {selectedDeal && (
              <p className="rounded-md bg-muted/50 px-2.5 py-1.5 text-detail text-muted-foreground">
                Inheriting from deal:{" "}
                <span className="font-medium text-foreground">{selectedDeal.model ?? "model —"}</span>
                {" · "}base {selectedDeal.baseFeePct != null ? `${selectedDeal.baseFeePct}%` : "—"}
                {" · "}incentive {selectedDeal.incentivePct != null ? `${selectedDeal.incentivePct}%` : "—"}
                {" · "}term {selectedDeal.termYears != null ? `${selectedDeal.termYears}y` : "—"}. Owner email & phone aren’t on the deal — add them below.
              </p>
            )}
          </div>
          <div className="space-y-1.5"><Label>Owner name</Label><Input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} /></div>
          <div className="space-y-1.5"><Label>Property name</Label><Input value={propertyName} onChange={(e) => setPropertyName(e.target.value)} /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label>Title (optional)</Label><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Management Agreement — …" /></div>
          <div className="space-y-1.5"><Label>Owner email</Label><Input type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} /></div>
          <div className="space-y-1.5"><Label>Owner phone</Label><Input value={ownerPhone} onChange={(e) => setOwnerPhone(e.target.value)} /></div>
          <div className="space-y-1.5"><Label>Contract value (₹)</Label><Input inputMode="numeric" value={contractValue} onChange={(e) => setContractValue(e.target.value)} /></div>
          <div className="space-y-1.5"><Label>Target sign date</Label><Input type="date" value={signByDate} onChange={(e) => setSignByDate(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={create} disabled={busy}>{busy ? "Creating…" : "Create contract"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
