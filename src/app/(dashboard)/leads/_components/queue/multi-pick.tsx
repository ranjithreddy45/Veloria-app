"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

export interface PickOption {
  value: string;
  label: string;
  count?: number;
}

/** A fold-out list of tick boxes: choose any number, each with its lead count. */
export function MultiPick({
  label,
  options,
  value,
  onChange,
  onOpen,
  empty = "Nothing to choose from",
}: {
  label: string;
  options: PickOption[] | null;
  value: string[];
  onChange: (next: string[]) => void;
  onOpen?: () => void;
  empty?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  // A ticked value with no leads left is still listed, so it can be unticked.
  const all = options && [...options, ...value.filter((v) => !options.some((o) => o.value === v)).map((v) => ({ value: v, label: v, count: 0 }))];
  return (
    <div className="rounded-xl border border-input bg-card dark:bg-input/30">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen(!open);
          if (!open) onOpen?.();
        }}
        className="flex min-h-10 w-full items-center justify-between gap-2 rounded-xl px-3.5 text-sm"
      >
        <span>
          {label}
          {value.length > 0 && <span className="ml-1.5 font-semibold text-primary">{value.length} chosen</span>}
        </span>
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div id={id} role="group" aria-label={label} className="max-h-56 overflow-y-auto border-t border-border p-1">
          {all === null ? (
            <p className="px-2 py-2 text-detail text-muted-foreground">Loading…</p>
          ) : all.length === 0 ? (
            <p className="px-2 py-2 text-detail text-muted-foreground">{empty}</p>
          ) : (
            all.map((o) => (
              <label key={o.value} className="flex min-h-11 cursor-pointer md:min-h-9 items-center gap-2.5 rounded-md px-2 text-body hover:bg-muted">
                <Checkbox
                  checked={value.includes(o.value)}
                  onCheckedChange={(v) => onChange(v === true ? [...value, o.value] : value.filter((x) => x !== o.value))}
                />
                <span className="min-w-0 flex-1 truncate" title={o.label}>
                  {o.label}
                </span>
                {o.count !== undefined && <span className="text-detail tabular-nums text-muted-foreground">{o.count}</span>}
              </label>
            ))
          )}
        </div>
      )}
    </div>
  );
}
