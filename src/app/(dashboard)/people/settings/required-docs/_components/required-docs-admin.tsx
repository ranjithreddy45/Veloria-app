"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, Loader2, Info, FileCheck, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  upsertRequiredDocType,
  toggleRequiredDocType,
  deleteRequiredDocType,
  type RequiredDocTypeRow,
} from "@/actions/hr-required-docs.actions";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ListBody, ListCard, ListFooter, ListSearch, ListTab, ListTabs, ListToolbar } from "@/components/ui/list-card";
import { LookBanner } from "../../../_components/look-banner";

// appliesTo option list — inline here so the server action file exports only
// async functions ("use server" constraint).
const APPLIES_TO_OPTIONS: { value: string; label: string }[] = [
  { value: "ALL", label: "All employees" },
  { value: "FULL_TIME", label: "Full-time" },
  { value: "PART_TIME", label: "Part-time" },
  { value: "CONTRACT", label: "Contract" },
  { value: "INTERN", label: "Intern" },
];
const APPLIES_TO_LABEL: Record<string, string> = Object.fromEntries(
  APPLIES_TO_OPTIONS.map((o) => [o.value, o.label])
);

interface Overview {
  employeesWithMissing: number;
  scanned: number;
  capped: boolean;
  cap: number;
}

/** The page's main button, for the title row. */
export function AddDocTypeButton() {
  return <DocTypeDialog />;
}

export function RequiredDocsAdmin({
  types,
  overview,
  documentsHref,
}: {
  types: RequiredDocTypeRow[];
  overview: Overview;
  /** Where the documents themselves are kept, when that page is switched on. */
  documentsHref?: string;
}) {
  // The tabs and the search box only narrow what is drawn.
  const [tab, setTab] = React.useState<"ALL" | "ON" | "OFF">("ALL");
  const [q, setQ] = React.useState("");
  const needle = q.trim().toLowerCase();
  const onCount = types.filter((t) => t.mandatory).length;
  const shown = types.filter(
    (t) =>
      (tab === "ALL" || (tab === "ON" ? t.mandatory : !t.mandatory)) &&
      (!needle || t.name.toLowerCase().includes(needle)),
  );

  return (
    <div className="space-y-6">
      <LookBanner
        tone={overview.employeesWithMissing > 0 ? "amber" : "green"}
        icon={overview.employeesWithMissing > 0 ? <Info /> : undefined}
        title={
          overview.employeesWithMissing > 0
            ? `${overview.employeesWithMissing} active ${overview.employeesWithMissing === 1 ? "employee is" : "employees are"} missing a mandatory document${overview.capped ? ` (of the first ${overview.cap} checked)` : ""}`
            : `${onCount} required`
        }
        href={documentsHref}
        linkLabel="Documents"
      >
        A missing mandatory document shows on the employee profile. An employee cannot be moved to Active until
        every mandatory document for their employment type is on file.
      </LookBanner>

      <ListCard>
        <ListTabs label="Required documents by kind">
          <ListTab active={tab === "ALL"} onClick={() => setTab("ALL")} count={types.length}>All</ListTab>
          <ListTab active={tab === "ON"} onClick={() => setTab("ON")} count={onCount}>Required</ListTab>
          <ListTab active={tab === "OFF"} onClick={() => setTab("OFF")} count={types.length - onCount}>Optional</ListTab>
        </ListTabs>
        <ListToolbar>
          <ListSearch value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search required documents" aria-label="Search required documents by name" />
        </ListToolbar>
        <ListBody>
          {shown.length === 0 ? (
            <EmptyState
              icon={types.length === 0 ? <FileCheck /> : <SearchX />}
              title={types.length === 0 ? "No required documents yet" : "No document matches"}
              description={types.length === 0
                ? "Add things like PAN Card, Aadhaar, Offer Letter or Signed Contract with Add document type."
                : "Try another tab, or clear the search box."}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Document</TableHead>
                  <TableHead>Required for</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>In use</TableHead>
                  <TableHead className="w-[92px] text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell><b className="font-[620]">{t.name}</b></TableCell>
                    <TableCell>{APPLIES_TO_LABEL[t.appliesTo] ?? t.appliesTo}</TableCell>
                    <TableCell>
                      {t.mandatory ? (
                        <Badge variant="teal" dot>Required</Badge>
                      ) : (
                        <Badge variant="gold" dot>Optional</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        <ActiveToggle id={t.id} active={t.active} />
                        <span className="text-[12.5px] text-muted-foreground">{t.active ? "On" : "Off"}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center gap-0.5">
                        <DocTypeDialog existing={t} />
                        <DeleteButton id={t.id} name={t.name} />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </ListBody>
        <ListFooter>
          <span>Set each document for one employment type, or for all staff. A document that is switched off is not asked for.</span>
        </ListFooter>
      </ListCard>
    </div>
  );
}

function ActiveToggle({ id, active }: { id: string; active: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  return (
    <Switch
      checked={active}
      disabled={pending}
      onCheckedChange={() =>
        startTransition(async () => {
          const res = await toggleRequiredDocType(id);
          if (!res.success) {
            toast.error(res.error);
            return;
          }
          router.refresh();
        })
      }
      aria-label={active ? "Deactivate document type" : "Activate document type"}
    />
  );
}

function DeleteButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8 text-muted-foreground hover:text-destructive"
      disabled={pending}
      title="Delete document type"
      onClick={() =>
        startTransition(async () => {
          if (!window.confirm(`Delete “${name}”? This can't be undone.`)) return;
          const res = await deleteRequiredDocType(id);
          if (!res.success) {
            toast.error(res.error);
            return;
          }
          router.refresh();
        })
      }
    >
      {pending ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
    </Button>
  );
}

function DocTypeDialog({ existing }: { existing?: RequiredDocTypeRow }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  const [name, setName] = React.useState(existing?.name ?? "");
  const [appliesTo, setAppliesTo] = React.useState(existing?.appliesTo ?? "ALL");
  const [mandatory, setMandatory] = React.useState(existing?.mandatory ?? true);
  const [order, setOrder] = React.useState(String(existing?.order ?? 0));

  function reset() {
    if (existing) return;
    setName("");
    setAppliesTo("ALL");
    setMandatory(true);
    setOrder("0");
  }

  function save() {
    setError(null);
    startTransition(async () => {
      const res = await upsertRequiredDocType({
        id: existing?.id,
        name,
        appliesTo,
        mandatory,
        order: Number.parseInt(order, 10) || 0,
      });
      if (!res.success) {
        setError(res.error);
        toast.error(res.error);
        return;
      }
      setOpen(false);
      reset();
      router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setError(null);
      }}
    >
      <DialogTrigger asChild>
        {existing ? (
          <Button variant="ghost" size="icon" className="size-10 text-muted-foreground sm:size-8" aria-label={`Edit ${existing.name}`}>
            <Pencil className="size-4" />
          </Button>
        ) : (
          <Button className="gap-1.5">
            <Plus className="size-4" /> Add document type
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{existing ? "Edit document type" : "New required document"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5">
            <Label className="text-detail">Document name</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. PAN Card"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Applies to</Label>
            <Select value={appliesTo} onValueChange={setAppliesTo}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {APPLIES_TO_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Sort order</Label>
            <Input
              type="number"
              value={order}
              onChange={(e) => setOrder(e.target.value)}
              className="w-28"
            />
          </div>
          <label className="flex items-center justify-between rounded-lg border p-2.5">
            <span className="text-body">
              Mandatory
              <span className="block text-meta text-muted-foreground">
                Blocks employee activation until on file.
              </span>
            </span>
            <Switch checked={mandatory} onCheckedChange={setMandatory} />
          </label>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending} className="gap-1.5">
            {pending && <Loader2 className="size-4 animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
