"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Pencil, Loader2, Sparkles, Layers, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  upsertPayComponent, togglePayComponent, seedDefaultPayComponents,
  type PayComponentRow,
} from "@/actions/hr-payroll-config.actions";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ListBody, ListCard, ListFooter, ListSearch, ListTab, ListTabs, ListToolbar } from "@/components/ui/list-card";

const CALC_LABELS: Record<string, string> = {
  FLAT: "Flat amount",
  PCT_OF_BASIC: "% of Basic",
  PCT_OF_CTC: "% of CTC",
  BALANCE: "Balance (residual)",
};
const KIND_LABELS: Record<string, string> = { EARNING: "Earning", DEDUCTION: "Deduction" };

function rateLabel(c: PayComponentRow): string {
  if (c.calcType === "FLAT") return `₹${c.rate.toLocaleString("en-IN")}/mo`;
  if (c.calcType === "BALANCE") return "residual";
  return `${c.rate}%`;
}

/** The page's main button, for the title row. "Seed defaults" sits in the empty list, once. */
export function PayComponentActions() {
  return <ComponentDialog />;
}

type Tab = "ALL" | "ACTIVE" | "INACTIVE";

export function PayComponentsAdmin({ components }: { components: PayComponentRow[] }) {
  // The tabs and the search box only narrow what is drawn.
  const [tab, setTab] = React.useState<Tab>("ALL");
  const [q, setQ] = React.useState("");
  const needle = q.trim().toLowerCase();
  const activeCount = components.filter((c) => c.active).length;
  const shown = components.filter(
    (c) =>
      (tab === "ALL" || (tab === "ACTIVE" ? c.active : !c.active)) &&
      (!needle || c.name.toLowerCase().includes(needle) || c.code.toLowerCase().includes(needle)),
  );

  return (
    <ListCard>
      <ListTabs label="Pay components by status">
        <ListTab active={tab === "ALL"} onClick={() => setTab("ALL")} count={components.length}>All</ListTab>
        <ListTab active={tab === "ACTIVE"} onClick={() => setTab("ACTIVE")} count={activeCount}>Active</ListTab>
        <ListTab active={tab === "INACTIVE"} onClick={() => setTab("INACTIVE")} count={components.length - activeCount}>Inactive</ListTab>
      </ListTabs>
      <ListToolbar>
        <ListSearch value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pay components" aria-label="Search pay components by name or code" />
      </ListToolbar>

      <ListBody>
        {shown.length === 0 ? (
          <EmptyState
            icon={components.length === 0 ? <Layers /> : <SearchX />}
            title={components.length === 0 ? "No pay components yet" : "No component matches"}
            description={components.length === 0
              ? "Use Seed defaults to add HRA, Conveyance, Medical and Special Allowance, or add your own."
              : "Try another tab, or clear the search box."}
            action={components.length === 0 ? <SeedButton /> : undefined}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Component</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Formula</TableHead>
                <TableHead>In CTC</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-12"><span className="sr-only">Edit</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <RowTitle sub={<span className="numeric">{c.code}</span>}>{c.name}</RowTitle>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={c.kind === "EARNING" ? "teal" : "pink"}>{KIND_LABELS[c.kind] ?? c.kind}</Badge>
                      {c.statutory !== "NONE" && <Badge variant="purple">{c.statutory}</Badge>}
                      {!c.taxable && <Badge variant="grey">Tax-free</Badge>}
                    </div>
                  </TableCell>
                  <TableCell>
                    {CALC_LABELS[c.calcType] ?? c.calcType}
                    {c.calcType !== "BALANCE" && <span className="text-muted-foreground"> · {rateLabel(c)}</span>}
                  </TableCell>
                  <TableCell>{c.partOfCtc ? "Part of CTC" : "Over and above CTC"}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2.5">
                      <ToggleActive id={c.id} active={c.active} />
                      <Badge variant={c.active ? "teal" : "gold"} dot>{c.active ? "Active" : "Inactive"}</Badge>
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <ComponentDialog existing={c} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </ListBody>
      <ListFooter>
        <span>
          PF, ESI, Professional Tax and TDS are worked out by payroll from current law. They are not added here as
          components.
        </span>
      </ListFooter>
    </ListCard>
  );
}

function SeedButton() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button
      variant="outline" className="gap-1.5" disabled={busy}
      onClick={async () => { setBusy(true); await seedDefaultPayComponents(); setBusy(false); router.refresh(); }}
    >
      {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} Seed defaults
    </Button>
  );
}

function ToggleActive({ id, active }: { id: string; active: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="flex items-center gap-2">
      <Switch
        checked={active}
        disabled={busy}
        onCheckedChange={async (v) => { setBusy(true); await togglePayComponent(id, v); setBusy(false); router.refresh(); }}
        aria-label={active ? "Deactivate component" : "Activate component"}
      />
      {busy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
    </div>
  );
}

function ComponentDialog({ existing }: { existing?: PayComponentRow }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [code, setCode] = React.useState(existing?.code ?? "");
  const [name, setName] = React.useState(existing?.name ?? "");
  const [kind, setKind] = React.useState(existing?.kind ?? "EARNING");
  const [calcType, setCalcType] = React.useState(existing?.calcType ?? "FLAT");
  const [rate, setRate] = React.useState(existing ? String(existing.rate) : "");
  const [taxable, setTaxable] = React.useState(existing?.taxable ?? true);
  const [partOfCtc, setPartOfCtc] = React.useState(existing?.partOfCtc ?? true);
  const [order, setOrder] = React.useState(existing ? String(existing.order) : "50");

  const needsRate = calcType !== "BALANCE";

  async function save() {
    setError(null);
    setSaving(true);
    const res = await upsertPayComponent({
      id: existing?.id,
      code,
      name,
      kind: kind as PayComponentRow["kind"],
      calcType: calcType as PayComponentRow["calcType"],
      rate: needsRate ? Number(rate) || 0 : 0,
      taxable,
      partOfCtc,
      order: Number(order) || 0,
      active: existing?.active ?? true,
    });
    setSaving(false);
    if (!res.success) { setError(res.error); return; }
    setOpen(false);
    if (!existing) {
      setCode(""); setName(""); setKind("EARNING"); setCalcType("FLAT");
      setRate(""); setTaxable(true); setPartOfCtc(true); setOrder("50");
    }
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {existing ? (
          <Button variant="ghost" size="icon" className="size-10 text-muted-foreground sm:size-8" aria-label={`Edit ${existing.name}`}><Pencil className="size-4" /></Button>
        ) : (
          <Button className="gap-1.5"><Plus className="size-4" /> Add component</Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{existing ? "Edit pay component" : "New pay component"}</DialogTitle>
          <DialogDescription>
            Earnings build up the salary; one “Balance” earning absorbs the residual so the structure sums to CTC.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 py-2 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="text-detail">Code</Label>
            <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="HRA" disabled={!!existing} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="House Rent Allowance" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Kind</Label>
            <Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(KIND_LABELS).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Calculation</Label>
            <Select value={calcType} onValueChange={(v) => setCalcType(v as typeof calcType)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(CALC_LABELS).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {needsRate && (
            <div className="space-y-1.5">
              <Label className="text-detail">{calcType === "FLAT" ? "Amount (₹/mo)" : "Rate (%)"}</Label>
              <Input type="number" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder={calcType === "FLAT" ? "1600" : "40"} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label className="text-detail">Order</Label>
            <Input type="number" value={order} onChange={(e) => setOrder(e.target.value)} placeholder="50" />
          </div>
          <label className="flex items-center gap-2 text-body sm:col-span-2">
            <Switch checked={taxable} onCheckedChange={setTaxable} /> Taxable
          </label>
          <label className="flex items-center gap-2 text-body sm:col-span-2">
            <Switch checked={partOfCtc} onCheckedChange={setPartOfCtc} /> Part of CTC
          </label>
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
