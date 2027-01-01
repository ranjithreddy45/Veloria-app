"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Pencil, Trash2, Loader2, GripVertical, ListPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { upsertCustomFieldDef, deleteCustomFieldDef } from "@/actions/hr-config.actions";
import { LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { ListBody, ListToolbar } from "@/components/ui/list-card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";

export interface FieldDef {
  id: string; key: string; label: string; type: string;
  options: string | null; required: boolean; isActive: boolean; order: number;
}

const TYPE_LABELS: Record<string, string> = {
  TEXT: "Text", NUMBER: "Number", DATE: "Date", SELECT: "Dropdown", BOOLEAN: "Yes / No",
};

export function CustomFieldsAdmin({ defs }: { defs: FieldDef[] }) {
  return (
    <>
      <ListToolbar end={<FieldDialog />}>
        <p className="min-w-0 flex-[1_1_220px] text-[13px] leading-snug text-muted-foreground">
          Extra fields on every employee profile. Add as many as you like.
        </p>
      </ListToolbar>
      <ListBody>
        {defs.length === 0 ? (
          <EmptyState
            icon={<ListPlus />}
            title="No custom fields yet"
            description="Add things like T-shirt size, Blood group or Laptop asset tag with Add field."
          />
        ) : (
          <div className="divide-y divide-[color:var(--look-rule,var(--border))]">
            {defs.map((d) => (
              <div key={d.id} className="flex items-center gap-[11px] px-[15px] py-[11px] sm:px-[22px]">
                <GripVertical className="size-4 shrink-0 text-muted-foreground/40" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={`${LOOK_ROW_NAME} truncate`}>{d.label}</span>
                    {d.required && <Badge variant="purple">Required</Badge>}
                    {!d.isActive && <Badge variant="gold" dot>Inactive</Badge>}
                  </div>
                  <span className={LOOK_ROW_SUB}>
                    {TYPE_LABELS[d.type] ?? d.type}{d.options ? ` · ${d.options}` : ""} · {d.key}
                  </span>
                </div>
                <FieldDialog existing={d} />
                {d.isActive && <DeleteButton id={d.id} label={d.label} />}
              </div>
            ))}
          </div>
        )}
      </ListBody>
    </>
  );
}

function DeleteButton({ id, label }: { id: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button
      variant="ghost" size="icon" className="size-10 text-muted-foreground hover:text-destructive sm:size-8"
      aria-label={`Deactivate ${label}`}
      disabled={busy}
      onClick={async () => { setBusy(true); await deleteCustomFieldDef(id); setBusy(false); router.refresh(); }}
      title="Deactivate field"
    >
      {busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
    </Button>
  );
}

function FieldDialog({ existing }: { existing?: FieldDef }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [label, setLabel] = React.useState(existing?.label ?? "");
  const [type, setType] = React.useState(existing?.type ?? "TEXT");
  const [options, setOptions] = React.useState(existing?.options ?? "");
  const [required, setRequired] = React.useState(existing?.required ?? false);

  async function save() {
    setError(null);
    setSaving(true);
    const res = await upsertCustomFieldDef({
      id: existing?.id, label, type, options: options || undefined, required, isActive: existing?.isActive ?? true,
    });
    setSaving(false);
    if (!res.success) { setError(res.error); return; }
    setOpen(false);
    if (!existing) { setLabel(""); setType("TEXT"); setOptions(""); setRequired(false); }
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {existing ? (
          <Button variant="ghost" size="icon" className="size-10 text-muted-foreground sm:size-8" aria-label={`Edit ${existing.label}`}><Pencil className="size-4" /></Button>
        ) : (
          <Button className="h-10 gap-1.5 sm:h-[38px]"><Plus className="size-4" /> Add field</Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{existing ? "Edit field" : "New custom field"}</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5">
            <Label className="text-detail">Label</Label>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Blood group" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-detail">Type</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(TYPE_LABELS).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {type === "SELECT" && (
            <div className="space-y-1.5">
              <Label className="text-detail">Choices (comma-separated)</Label>
              <Input value={options} onChange={(e) => setOptions(e.target.value)} placeholder="A+, A-, B+, O+ ..." />
            </div>
          )}
          <label className="flex items-center gap-2 text-body">
            <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} className="size-4" />
            Required field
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
