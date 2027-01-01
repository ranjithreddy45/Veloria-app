"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, Loader2, Layers, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  RowTitle, Table, TableHeader, TableBody, TableHead, TableRow, TableCell,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  upsertGrade, toggleGrade, deleteGrade, type GradeListItem,
} from "@/actions/hr-grade.actions";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ListBody, ListCard, ListFooter, ListSearch, ListTab, ListTabs, ListToolbar } from "@/components/ui/list-card";

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

/** The page's main button, for the title row. */
export function AddGradeButton() {
  return <GradeDialog />;
}

export function GradesAdmin({ grades }: { grades: GradeListItem[] }) {
  // The tabs and the search box only narrow what is drawn.
  const [tab, setTab] = React.useState<"ALL" | "ON" | "OFF">("ALL");
  const [q, setQ] = React.useState("");
  const needle = q.trim().toLowerCase();
  const onCount = grades.filter((g) => g.isActive).length;
  const shown = grades.filter(
    (g) =>
      (tab === "ALL" || (tab === "ON" ? g.isActive : !g.isActive)) &&
      (!needle || g.name.toLowerCase().includes(needle) || g.code.toLowerCase().includes(needle)),
  );

  return (
    <ListCard>
      <ListTabs label="Pay grades by status">
        <ListTab active={tab === "ALL"} onClick={() => setTab("ALL")} count={grades.length}>All</ListTab>
        <ListTab active={tab === "ON"} onClick={() => setTab("ON")} count={onCount}>Active</ListTab>
        <ListTab active={tab === "OFF"} onClick={() => setTab("OFF")} count={grades.length - onCount}>Inactive</ListTab>
      </ListTabs>
      <ListToolbar>
        <ListSearch value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pay grades" aria-label="Search pay grades by name or code" />
      </ListToolbar>
      <ListBody>
        {shown.length === 0 ? (
          <EmptyState
            icon={grades.length === 0 ? <Layers /> : <SearchX />}
            title={grades.length === 0 ? "No pay grades yet" : "No grade matches"}
            description={grades.length === 0
              ? "Add the first one with Add grade. A grade has a level and, if you wish, a CTC range."
              : "Try another tab, or clear the search box."}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Grade</TableHead>
                <TableHead className="w-[80px] text-right">Level</TableHead>
                <TableHead className="text-right">Minimum</TableHead>
                <TableHead className="text-right">Maximum</TableHead>
                <TableHead className="w-[120px]">Status</TableHead>
                <TableHead className="w-[96px] text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((g) => (
                <TableRow key={g.id}>
                  <TableCell>
                    <RowTitle sub={<span className="numeric">{g.code}</span>}>{g.name}</RowTitle>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{g.level}</TableCell>
                  <TableCell className="text-right tabular-nums">{g.minCtc == null ? "—" : inr.format(g.minCtc)}</TableCell>
                  <TableCell className="text-right tabular-nums">{g.maxCtc == null ? "—" : inr.format(g.maxCtc)}</TableCell>
                  <TableCell>
                    <ToggleStatus id={g.id} isActive={g.isActive} />
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-0.5">
                      <GradeDialog existing={g} />
                      <DeleteButton id={g.id} name={g.name} />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </ListBody>
      <ListFooter>
        <span>Tap a status to switch a grade on or off. An inactive grade cannot be picked for a new salary.</span>
      </ListFooter>
    </ListCard>
  );
}

function ToggleStatus({ id, isActive }: { id: string; isActive: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  function onToggle() {
    startTransition(async () => {
      const res = await toggleGrade(id);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={pending}
      className="inline-flex min-h-10 items-center gap-1 rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 sm:min-h-7"
      title={isActive ? "Set inactive" : "Set active"}
    >
      <Badge variant={isActive ? "teal" : "gold"} dot>{isActive ? "Active" : "Inactive"}</Badge>
    </button>
  );
}

function DeleteButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  function onConfirm() {
    startTransition(async () => {
      const res = await deleteGrade(id);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-10 text-muted-foreground hover:text-destructive sm:size-8"
          title="Delete"
          aria-label={`Delete ${name}`}
        >
          <Trash2 className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Delete pay grade</DialogTitle>
        </DialogHeader>
        <p className="py-2 text-sm text-muted-foreground">
          Delete the grade <span className="font-medium text-foreground">{name}</span>? This can&apos;t be undone.
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm} disabled={pending} className="gap-1.5">
            {pending && <Loader2 className="size-4 animate-spin" />} Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function GradeDialog({ existing }: { existing?: GradeListItem }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  const [code, setCode] = React.useState(existing?.code ?? "");
  const [name, setName] = React.useState(existing?.name ?? "");
  const [level, setLevel] = React.useState(String(existing?.level ?? 0));
  const [minCtc, setMinCtc] = React.useState(existing?.minCtc != null ? String(existing.minCtc) : "");
  const [maxCtc, setMaxCtc] = React.useState(existing?.maxCtc != null ? String(existing.maxCtc) : "");
  const [isActive, setIsActive] = React.useState(existing?.isActive ?? true);

  function reset() {
    setCode(existing?.code ?? "");
    setName(existing?.name ?? "");
    setLevel(String(existing?.level ?? 0));
    setMinCtc(existing?.minCtc != null ? String(existing.minCtc) : "");
    setMaxCtc(existing?.maxCtc != null ? String(existing.maxCtc) : "");
    setIsActive(existing?.isActive ?? true);
  }

  function parseCtc(v: string): number | null {
    const t = v.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }

  function onSave() {
    startTransition(async () => {
      const res = await upsertGrade({
        id: existing?.id,
        code,
        name,
        level: Number(level) || 0,
        minCtc: parseCtc(minCtc),
        maxCtc: parseCtc(maxCtc),
        isActive,
        order: existing?.order ?? 0,
      });
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      setOpen(false);
      if (!existing) reset();
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) reset(); }}>
      <DialogTrigger asChild>
        {existing ? (
          <Button variant="ghost" size="icon" className="size-10 text-muted-foreground sm:size-8" title="Edit" aria-label={`Edit ${existing.name}`}>
            <Pencil className="size-4" />
          </Button>
        ) : (
          <Button className="gap-1.5">
            <Plus className="size-4" /> Add grade
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{existing ? "Edit pay grade" : "New pay grade"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-detail">Code</Label>
              <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. L3" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label className="text-detail">Level</Label>
              <Input
                type="number"
                min={0}
                value={level}
                onChange={(e) => setLevel(e.target.value)}
                placeholder="0"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Senior Executive" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-detail">Min CTC (₹)</Label>
              <Input
                type="number"
                min={0}
                inputMode="numeric"
                value={minCtc}
                onChange={(e) => setMinCtc(e.target.value)}
                placeholder="Optional"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-detail">Max CTC (₹)</Label>
              <Input
                type="number"
                min={0}
                inputMode="numeric"
                value={maxCtc}
                onChange={(e) => setMaxCtc(e.target.value)}
                placeholder="Optional"
              />
            </div>
          </div>
          <label className="flex items-center justify-between gap-2 text-body">
            <span>Active</span>
            <Switch checked={isActive} onCheckedChange={setIsActive} />
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onSave} disabled={pending} className="gap-1.5">
            {pending && <Loader2 className="size-4 animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
