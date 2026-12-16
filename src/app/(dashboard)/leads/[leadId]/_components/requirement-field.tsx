"use client";

// ============================================================
// One Step 2 (Requirements) value, editable in place.
// ------------------------------------------------------------
// Saves ONE field through the existing updateLead action (same permission,
// trashed-lead, venue-scope and event-date checks as the full Edit form). A
// field is only ever written when the rep picks a new value: there is no
// inline "clear", so nothing here sends an empty string or 0 (updateLead
// stores `x || null`, which would blank the field). Slot and food only offer
// the edit form's own options, plus the value already stored.
//
// Flow: show the new value at once (spinner) -> updateLead -> "Saved" tick and
// router.refresh(); on error a toast, the old value back, and a refresh.
// The Next-step bar can ask a field to open itself by dispatching
// `lead:focus-field` with the field name as `detail`.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, Loader2Icon, PencilIcon, PlusIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import { updateLead } from "@/actions/lead.actions";
import { cn, formatINR } from "@/lib/utils";
import { formatEventDay, istDayKey } from "@/lib/sales/lead-journey";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type RequirementFieldName = "slot" | "vegNonVeg" | "guestCount" | "eventDate" | "preferredVenueId" | "perPlateBudget";

type Value = string | number | Date | null;

export interface RequirementFieldProps {
  leadId: string;
  field: RequirementFieldName;
  value: Value;
  /** preferredVenueId only: the venues the edit form offers (leadVenueOptions). */
  venues?: { id: string; name: string }[];
  /** The Next-step bar's one-tap version (slot: the Lunch / Dinner buttons straight away). */
  compact?: boolean;
  /** preferredVenueId only: Steps 3-4 have saved packages (they follow the venue). */
  hasPlanPackages?: boolean;
  /** Text to show for the current value when it can't be derived (e.g. an inactive venue's name). */
  display?: string | null;
}

const LABEL: Record<RequirementFieldName, string> = {
  slot: "slot",
  vegNonVeg: "veg / non-veg",
  guestCount: "guest count",
  eventDate: "event date",
  preferredVenueId: "preferred venue",
  perPlateBudget: "per-plate budget",
};

/** Step 2 needs these: an empty one is shown in amber. */
const REQUIRED: ReadonlySet<RequirementFieldName> = new Set(["slot", "guestCount", "eventDate"]);

/** The edit form's options (lead-form.tsx). */
const SLOT_OPTIONS = ["Lunch", "Dinner"];
const FOOD_OPTIONS = ["Veg", "Non Veg", "Both", "Custom", "None"];

const FOCUS_EVENT = "lead:focus-field";

function toDate(v: Value): Date | null {
  if (v === null || v === "" || typeof v === "number") return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isEmpty(field: RequirementFieldName, v: Value): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === "string") return v.trim() === "";
  if (typeof v === "number") return !(v > 0);
  if (field === "eventDate") return !toDate(v);
  return false;
}

/** Stable comparison key for a value (Dates by India's calendar day, the same on server and browser). */
function keyOf(field: RequirementFieldName, v: Value): string {
  if (isEmpty(field, v)) return "";
  if (field === "eventDate") return istDayKey(toDate(v)!);
  return String(v).trim();
}

export function RequirementField({ leadId, field, value, venues = [], compact = false, hasPlanPackages = false, display = null }: RequirementFieldProps) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [pending, setPending] = React.useState<{ value: Value } | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const editorRef = React.useRef<HTMLDivElement>(null);
  // The Add / pencil button. After a save or cancel the editor unmounts, so
  // focus goes back here (keyboard and screen-reader users keep their place).
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const refocus = React.useRef(false);
  const savedTimer = React.useRef<number | null>(null);

  // A new saved value from the server replaces the optimistic one
  // (adjusting state while rendering, not in an effect).
  const valueKey = keyOf(field, value);
  const [seenKey, setSeenKey] = React.useState(valueKey);
  if (seenKey !== valueKey) {
    setSeenKey(valueKey);
    setPending(null);
  }

  const current: Value = pending ? pending.value : value;
  const empty = isEmpty(field, current);
  const label = LABEL[field];

  React.useEffect(() => () => {
    if (savedTimer.current) window.clearTimeout(savedTimer.current);
  }, []);

  React.useEffect(() => {
    if (refocus.current && !editing && !saving && triggerRef.current) {
      refocus.current = false;
      triggerRef.current.focus({ preventScroll: true });
    }
  });

  // The Next-step bar's "Add slot" button: open this editor and focus it.
  // The compact copy in the bar ignores it (focusing it would scroll back up).
  const openRef = React.useRef<() => void>(() => {});
  React.useEffect(() => {
    openRef.current = openEditor;
  });
  React.useEffect(() => {
    if (compact) return;
    function onFocusField(e: Event) {
      if ((e as CustomEvent<string>).detail !== field) return;
      openRef.current();
      requestAnimationFrame(() => {
        const el = editorRef.current?.querySelector<HTMLElement>("input, button, [role=combobox]");
        el?.focus();
      });
    }
    window.addEventListener(FOCUS_EVENT, onFocusField);
    return () => window.removeEventListener(FOCUS_EVENT, onFocusField);
  }, [compact, field]);

  function openEditor() {
    if (field === "guestCount" || field === "perPlateBudget") setDraft(empty ? "" : String(current));
    setEditing(true);
  }

  function cancel() {
    if (!compact) refocus.current = true;
    setEditing(false);
    setDraft("");
  }

  async function save(next: Value) {
    if (keyOf(field, next) === keyOf(field, current)) {
      cancel();
      return;
    }
    // Never send an empty value: updateLead would store null (a clear).
    if (isEmpty(field, next)) return;
    if (!compact) refocus.current = true;
    setPending({ value: next });
    setEditing(false);
    setSaving(true);
    setSaved(false);
    try {
      const data =
        field === "slot"
          ? { slot: next as "Lunch" | "Dinner" }
          : field === "vegNonVeg"
            ? { vegNonVeg: String(next) }
            : field === "guestCount"
              ? { guestCount: Number(next) }
              : field === "perPlateBudget"
                ? { perPlateBudget: Number(next) }
                : field === "preferredVenueId"
                  ? { preferredVenueId: String(next) }
                  : { eventDate: next as Date };
      const res = await updateLead(leadId, data);
      if (res.success) {
        setSaved(true);
        if (savedTimer.current) window.clearTimeout(savedTimer.current);
        savedTimer.current = window.setTimeout(() => setSaved(false), 2500);
      } else {
        toast.error(res.error);
        setPending(null);
      }
    } catch {
      toast.error(`Couldn't save the ${label}. Try again.`);
      setPending(null);
    } finally {
      setSaving(false);
      router.refresh();
    }
  }

  function commitNumber() {
    const raw = draft.trim();
    if (field === "guestCount") {
      if (!/^\d+$/.test(raw) || Number(raw) < 1) {
        toast.error("Guest count must be a whole number of at least 1.");
        return;
      }
      void save(Number(raw));
      return;
    }
    const n = Number(raw);
    if (!raw || !Number.isFinite(n) || n < 1) {
      toast.error("Per-plate budget must be at least ₹1.");
      return;
    }
    void save(n);
  }

  // ---- Display text for the current value ----
  let text: string | null = null;
  if (!empty) {
    if (field === "eventDate") text = formatEventDay(toDate(current));
    else if (field === "guestCount") text = Number(current).toLocaleString("en-IN");
    else if (field === "perPlateBudget") text = formatINR(Number(current));
    else if (field === "preferredVenueId") text = venues.find((v) => v.id === current)?.name ?? display ?? "Chosen venue";
    else text = String(current).trim();
  }
  const numeric = field === "eventDate" || field === "guestCount" || field === "perPlateBudget";

  const status = (
    <span aria-live="polite" className="inline-flex items-center">
      {saving ? (
        <Loader2Icon className="size-3.5 animate-spin text-muted-foreground" aria-label="Saving" />
      ) : saved ? (
        <span className="inline-flex items-center gap-1 text-meta font-medium text-success">
          <CheckIcon className="size-3.5 animate-check-pop" strokeWidth={3} aria-hidden />
          Saved
        </span>
      ) : null}
    </span>
  );

  // ---- One-tap choice lists (slot, food) ----
  function choices(options: string[], size: "sm" | "xs") {
    const stored = typeof current === "string" ? current.trim() : "";
    const list = stored && !options.includes(stored) ? [...options, stored] : options;
    return (
      <div ref={editorRef} role="group" aria-label={`Choose ${label}`} className="flex flex-wrap items-center gap-1">
        {list.map((o) => {
          const on = o === stored;
          return (
            <Button
              key={o}
              type="button"
              size={size}
              variant={on ? "default" : "outline"}
              aria-pressed={on}
              disabled={saving}
              // 32px tap target on phones; the compact desktop size from sm up.
              className={cn("rounded-full", size === "sm" ? "px-3.5" : "h-8 px-2.5 sm:h-6")}
              onClick={() => void save(o)}
              onKeyDown={(e) => e.key === "Escape" && cancel()}
            >
              {o}
            </Button>
          );
        })}
      </div>
    );
  }

  // The bar's slot: Lunch / Dinner right away, one tap saves.
  if (compact && field === "slot") {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {choices(SLOT_OPTIONS, "sm")}
        {status}
      </div>
    );
  }

  const valueText = text ? (
    <span className={cn("min-w-0 break-words text-sm font-medium", numeric && "numeric")}>{text}</span>
  ) : null;

  const addButton = (
    <Button
      type="button"
      size="xs"
      variant="outline"
      ref={triggerRef}
      aria-label={`Add ${label}`}
      className={cn(
        "h-8 rounded-full sm:h-6",
        REQUIRED.has(field) ? "border-warning/40 bg-warning/10 text-warning hover:bg-warning/15" : "text-muted-foreground",
      )}
      onClick={field === "eventDate" ? undefined : openEditor}
    >
      <PlusIcon />
      Add
    </Button>
  );
  const editButton = (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      ref={triggerRef}
      aria-label={`Edit ${label}`}
      className="size-8 text-muted-foreground sm:size-6"
      onClick={field === "eventDate" ? undefined : openEditor}
    >
      <PencilIcon />
    </Button>
  );
  const trigger = saving ? null : empty ? addButton : editButton;

  // ---- Event date: a calendar in a popover (the trigger is the Add / pencil button) ----
  if (field === "eventDate") {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {valueText}
        <Popover open={editing} onOpenChange={(o) => (o ? openEditor() : cancel())}>
          {trigger && <PopoverTrigger asChild>{trigger}</PopoverTrigger>}
          <PopoverContent className="w-auto p-0" align="start">
            <div ref={editorRef}>
              <Calendar
                mode="single"
                selected={toDate(current) ?? undefined}
                defaultMonth={toDate(current) ?? undefined}
                // Sent as the Calendar gives it, exactly like the edit form.
                onSelect={(d) => d && void save(d)}
                disabled={(d) => d < today}
              />
            </div>
          </PopoverContent>
        </Popover>
        {status}
      </div>
    );
  }

  if (!editing) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {valueText}
        {trigger}
        {status}
      </div>
    );
  }

  // ---- Editors ----
  const cancelButton = (
    <Button type="button" size="icon-xs" variant="ghost" aria-label="Cancel" className="size-8 text-muted-foreground sm:size-6" onClick={cancel}>
      <XIcon />
    </Button>
  );

  if (field === "slot" || field === "vegNonVeg") {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {choices(field === "slot" ? SLOT_OPTIONS : FOOD_OPTIONS, "xs")}
        {cancelButton}
      </div>
    );
  }

  if (field === "preferredVenueId") {
    return (
      <div ref={editorRef} className="min-w-0 space-y-1.5">
        <div className="flex min-w-0 items-center gap-1">
          <Select value={typeof current === "string" && current ? current : undefined} onValueChange={(v) => void save(v)}>
            <SelectTrigger size="sm" className="h-8 min-w-0 flex-1" aria-label="Preferred venue">
              <SelectValue placeholder="Choose a venue" />
            </SelectTrigger>
            <SelectContent>
              {venues.map((v) => (
                <SelectItem key={v.id} value={v.id}>
                  {v.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {cancelButton}
        </div>
        {hasPlanPackages && (
          <p className="text-meta text-muted-foreground">
            Steps 3–4 list this venue&apos;s packages; choices not offered there drop on the next save.
          </p>
        )}
      </div>
    );
  }

  // guestCount / perPlateBudget: a number box. Enter saves, Esc cancels.
  return (
    <div ref={editorRef} className="flex min-w-0 items-center gap-1">
      <Input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={label}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commitNumber();
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancel();
          }
        }}
        placeholder={field === "guestCount" ? "e.g. 300" : "₹ per plate"}
        className="numeric h-8 w-24 min-w-0"
      />
      <Button type="button" size="icon-sm" aria-label={`Save ${label}`} onClick={commitNumber}>
        <CheckIcon />
      </Button>
      {cancelButton}
    </div>
  );
}
