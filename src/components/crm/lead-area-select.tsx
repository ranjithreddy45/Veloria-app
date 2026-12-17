"use client";

// The lead Area dropdown: built-in areas, the areas the team added, and
// "+ Add a new area…", which saves the typed name to the list for everyone
// (src/actions/lead-area.actions.ts) and picks it.

import * as React from "react";
import { PlusIcon, Loader2Icon } from "lucide-react";
import { toast } from "sonner";

import { addCustomLeadArea, listCustomLeadAreas } from "@/actions/lead-area.actions";
import { CUSTOM_AREA_MAX_LENGTH, LEAD_AREAS, areaLabel, isCustomAreaKey } from "@/lib/crm/areas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const NO_AREA = "__no_area__";
const ADD_AREA = "__add_area__";

// Shared by every dropdown on the page. Re-fetched when older than a minute
// (so areas a colleague adds show up when a dropdown opens); a failed fetch is
// not remembered, so the next open tries again.
const FRESH_MS = 60_000;
let cache: string[] | null = null;
let cachedAt = 0;
let inflight: Promise<string[]> | null = null;
const listeners = new Set<(keys: string[]) => void>();

function loadCustomAreas(): Promise<string[]> {
  if (cache && Date.now() - cachedAt < FRESH_MS) return Promise.resolve(cache);
  if (!inflight) {
    inflight = listCustomLeadAreas()
      .then((r) => {
        if (!r.success) throw new Error(r.error);
        cache = r.data;
        cachedAt = Date.now();
        listeners.forEach((l) => l(r.data));
        return r.data;
      })
      .catch(() => cache ?? [])
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

function rememberCustomArea(key: string) {
  if (!isCustomAreaKey(key)) return;
  const next = [...(cache ?? []).filter((k) => k !== key), key].sort((a, b) =>
    (areaLabel(a) ?? a).localeCompare(areaLabel(b) ?? b)
  );
  cache = next;
  listeners.forEach((l) => l(next));
}

/** The team-added area keys (loads once, updates when one is added). */
export function useCustomLeadAreas(): string[] {
  const [keys, setKeys] = React.useState<string[]>(cache ?? []);
  React.useEffect(() => {
    listeners.add(setKeys);
    loadCustomAreas().then(setKeys);
    return () => {
      listeners.delete(setKeys);
    };
  }, []);
  return keys;
}

export function LeadAreaSelect({
  value,
  onChange,
  disabled,
  canAdd = true,
  triggerClassName,
  wrapTrigger,
}: {
  /** The area key, or "" / null for not known. */
  value: string | null | undefined;
  /** Called with the chosen key, or "" for not known. */
  onChange: (key: string) => void;
  disabled?: boolean;
  /** Show "+ Add a new area…" (needs permission to edit leads). */
  canAdd?: boolean;
  triggerClassName?: string;
  /** Lets a form wrap the trigger (e.g. in FormControl). */
  wrapTrigger?: (trigger: React.ReactElement) => React.ReactNode;
}) {
  const custom = useCustomLeadAreas();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [adding, setAdding] = React.useState(false);

  // A lead can carry an added area that is no longer offered; still show it.
  const customKeys = value && isCustomAreaKey(value) && !custom.includes(value) ? [...custom, value] : custom;

  async function add() {
    setAdding(true);
    try {
      const r = await addCustomLeadArea(name);
      if (!r.success) {
        toast.error(r.error);
        return;
      }
      rememberCustomArea(r.data.key);
      toast.success(
        r.data.existed ? `"${r.data.label}" is already in the list, so it was picked` : `Added "${r.data.label}" to the area list`
      );
      setOpen(false);
      setName("");
      onChange(r.data.key);
    } catch {
      toast.error("Could not add that area. Please try again.");
    } finally {
      setAdding(false);
    }
  }

  const trigger = (
    <SelectTrigger className={triggerClassName} aria-label="Area">
      <SelectValue placeholder="Not known" />
    </SelectTrigger>
  );

  return (
    <>
      <Select
        value={value || NO_AREA}
        onValueChange={(v) => {
          if (v === ADD_AREA) {
            setOpen(true);
            return;
          }
          onChange(v === NO_AREA ? "" : v);
        }}
        onOpenChange={(o) => {
          if (o) void loadCustomAreas();
        }}
        disabled={disabled}
      >
        {wrapTrigger ? wrapTrigger(trigger) : trigger}
        <SelectContent>
          <SelectItem value={NO_AREA}>Not known</SelectItem>
          {LEAD_AREAS.map((a) => (
            <SelectItem key={a.key} value={a.key}>
              {a.label}
            </SelectItem>
          ))}
          {customKeys.length > 0 && (
            <>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>Added by the team</SelectLabel>
                {customKeys.map((k) => (
                  <SelectItem key={k} value={k}>
                    {areaLabel(k)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </>
          )}
          {canAdd && (
            <>
              <SelectSeparator />
              <SelectItem value={ADD_AREA} className="text-primary font-medium">
                <PlusIcon className="size-4" /> Add a new area…
              </SelectItem>
            </>
          )}
        </SelectContent>
      </Select>

      <Dialog open={open} onOpenChange={(o) => !adding && setOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!adding) void add();
            }}
            className="space-y-4"
          >
            <DialogHeader>
              <DialogTitle>Add a new area</DialogTitle>
              <DialogDescription>
                It is saved to the Area list for everyone, and set on this lead.
              </DialogDescription>
            </DialogHeader>
            <Input
              autoFocus
              value={name}
              maxLength={CUSTOM_AREA_MAX_LENGTH}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Sarjapur Road"
              aria-label="New area name"
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={adding}>
                Cancel
              </Button>
              <Button type="submit" disabled={adding || name.trim().length < 2}>
                {adding && <Loader2Icon className="size-4 animate-spin" />} Add area
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
