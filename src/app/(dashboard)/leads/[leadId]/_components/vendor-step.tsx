"use client";

// ============================================================
// Step 3 (Vendor Selection): pick the vendor packages the client wants
// (décor, photography, AV …). Food services (catering, live counters, cakes …)
// are NOT here; they belong to Step 4 (Food Package).
// ------------------------------------------------------------
// Options are the packages offered at the lead's preferred venue
// (getQuotePackageOptions, loaded by the page). Saving writes only the new
// LeadPlan tables through saveLeadVendorChoices; nothing happens until the
// rep presses Save. Per-plate packages follow the guest count at quote time.
//
// Layout rule: tapping or saving never moves what is under the rep's finger.
// The catalogue comes first, in a box of bounded height that scrolls in place
// (on phones too, so the running estimate and Save are never more than one
// screen away); a chosen row opens its quantity controls below its own title
// (only rows below it move); the estimate and Save sit in a footer tray right
// under the catalogue; a banner shown on first render stays until the step
// unmounts. (A `sticky` tray cannot work here: the dashboard's <main> is an
// overflow container that never scrolls, so sticky never engages.)
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, Loader2, Minus, Plus, Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { cn, formatINR } from "@/lib/utils";
import { VENDOR_MODULE_CATEGORY_LABELS, VENDOR_PACKAGE_PRICE_UNIT_LABELS } from "@/lib/constants";
import { saveLeadVendorChoices } from "@/actions/lead-plan.actions";
import { MAX_PACKAGE_QTY, isFoodVendorCategory } from "@/schemas/lead-plan.schema";
import { planLineQty, stepVendors } from "@/lib/sales/lead-journey";
import type { LeadPlanDTO } from "@/lib/sales/lead-journey.types";
import type { QuotePackageOption } from "@/lib/sales/quotation-calc";
import { StepNotice } from "./lead-step-section";

export interface VendorStepProps {
  leadId: string;
  /** getQuotePackageOptions(lead.preferredVenueId). Food services are filtered out here. */
  options: QuotePackageOption[];
  /** The saved plan (null when nothing saved yet). */
  plan: LeadPlanDTO | null;
  /** Current Lead.guestCount (per-plate quantities follow it). */
  guestCount: number | null;
  /** access.canReadQuotes. False: "No access", nothing else rendered. */
  canRead: boolean;
  /** access.canSaveChoices (leads:update + quotes:read). False: read-only view. */
  canSave: boolean;
  /** Old lead: e.g. "Covered in quotation VG-Q-0012" (journey step note when step.legacy). */
  legacyNote?: string | null;
  /** The preferred venue's name, for the "offered at" line. */
  venueName?: string | null;
  /** Category key -> label (listVendorCategories). Falls back to the built-in labels. */
  categoryLabels?: Record<string, string>;
}

type Selected = Map<string, number | null>;

/** Classes shared by the Step 3 and Step 4 footer trays (bleeds to the section's px-4 / sm:px-6 edges). */
const TRAY = "-mx-4 -mb-4 border-t bg-muted/30 px-4 py-3 sm:-mx-6 sm:px-6";

export function unitLabel(unit: string | null | undefined): string {
  return (unit && VENDOR_PACKAGE_PRICE_UNIT_LABELS[unit]) || (unit ? unit.toLowerCase().replace(/_/g, " ") : "");
}

export function categoryLabel(key: string, labels?: Record<string, string>): string {
  return labels?.[key] ?? VENDOR_MODULE_CATEGORY_LABELS[key] ?? key.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function initialSelection(plan: LeadPlanDTO | null): Selected {
  const m: Selected = new Map();
  if (plan?.vendorsStatus === "SELECTED") {
    for (const v of stepVendors(plan.vendors, "vendors")) m.set(v.vendorPackageId, v.qty);
  }
  return m;
}

/** Order-independent fingerprint of the local choices (for the refresh guard and "just saved"). */
function serialize(selected: Selected, notNeeded: boolean): string {
  if (notNeeded) return "NOT_NEEDED";
  return [...selected]
    .map(([id, q]) => `${id}:${q ?? "-"}`)
    .sort()
    .join("|");
}

/** The billed quantity hit the package minimum (more than was asked for). */
export function minApplied(o: { priceUnit: string | null | undefined; minPax: number | null | undefined }, qty: number | null, guestCount: number | null): boolean {
  if (!o.minPax || o.minPax <= 1) return false;
  const asked = o.priceUnit === "PER_PLATE" ? guestCount ?? 0 : qty ?? 0;
  return asked < o.minPax;
}

export function VendorStep({
  leadId,
  options,
  plan,
  guestCount,
  canRead,
  canSave,
  legacyNote,
  venueName,
  categoryLabels,
}: VendorStepProps) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<Selected>(() => initialSelection(plan));
  const [notNeeded, setNotNeeded] = React.useState<boolean>(plan?.vendorsStatus === "NOT_NEEDED");
  const [saving, setSaving] = React.useState(false);
  // The fingerprint that was just saved, until the refreshed plan arrives:
  // keeps the tray on "Saved" (and Save disabled) in between.
  const [justSaved, setJustSaved] = React.useState<string | null>(null);
  // Decided once: the legacy banner must not vanish after the first save
  // (that would shift everything below it under the rep's finger).
  const [showLegacy] = React.useState(() => !!legacyNote && !plan?.vendorsStatus);

  // Latest local choices, readable from the re-sync effect below.
  const live = React.useRef({ selected, notNeeded });
  React.useEffect(() => {
    live.current = { selected, notNeeded };
  });
  // Fingerprint sent by the save in flight (null = nothing pending).
  const pendingRef = React.useRef<string | null>(null);

  // Re-sync after a save + router.refresh() brings a new plan down, unless the
  // rep kept tapping while it was in flight (their newer taps win). The rep's
  // own row order is kept; ids new to the plan are appended.
  const planKey = `${plan?.vendorsStatus ?? ""}|${plan?.vendorsSavedAt ?? ""}`;
  const lastKey = React.useRef(planKey);
  React.useEffect(() => {
    if (lastKey.current === planKey) return;
    lastKey.current = planKey;
    const pending = pendingRef.current;
    pendingRef.current = null;
    setJustSaved(null);
    if (pending !== null && serialize(live.current.selected, live.current.notNeeded) !== pending) return;
    const fromPlan = initialSelection(plan);
    setSelected((prev) => {
      const next: Selected = new Map();
      for (const id of prev.keys()) if (fromPlan.has(id)) next.set(id, fromPlan.get(id) ?? null);
      for (const [id, q] of fromPlan) if (!next.has(id)) next.set(id, q);
      return next;
    });
    setNotNeeded(plan?.vendorsStatus === "NOT_NEEDED");
  }, [planKey, plan]);

  const vendorOptions = React.useMemo(() => options.filter((o) => !isFoodVendorCategory(o.category)), [options]);
  const byId = React.useMemo(() => new Map(vendorOptions.map((o) => [o.id, o])), [vendorOptions]);

  // Saved packages that are no longer offered at this venue:
  // they can't be saved again, so they are listed and dropped on the next save.
  const savedVendors = React.useMemo(
    () => (plan?.vendorsStatus === "SELECTED" ? stepVendors(plan.vendors, "vendors") : []),
    [plan],
  );
  const unavailable = savedVendors.filter((v) => !byId.has(v.vendorPackageId));

  // Category chips: every category on offer, with its count.
  const categories = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of vendorOptions) counts.set(o.category, (counts.get(o.category) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => categoryLabel(a[0], categoryLabels).localeCompare(categoryLabel(b[0], categoryLabels)));
  }, [vendorOptions, categoryLabels]);
  const activeCategory = category && categories.some(([c]) => c === category) ? category : null;

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = vendorOptions.filter(
      (o) =>
        (!activeCategory || o.category === activeCategory) &&
        (!q || [o.name, o.vendorName, o.category, categoryLabel(o.category, categoryLabels)].some((s) => s?.toLowerCase().includes(q))),
    );
    const groups = new Map<string, QuotePackageOption[]>();
    for (const o of list) {
      const g = groups.get(o.category) ?? [];
      g.push(o);
      groups.set(o.category, g);
    }
    return [...groups.entries()].sort((a, b) => categoryLabel(a[0], categoryLabels).localeCompare(categoryLabel(b[0], categoryLabels)));
  }, [query, activeCategory, vendorOptions, categoryLabels]);

  if (!canRead) {
    return (
      <StepNotice title="No access">
        Vendor packages are visible to roles that can read quotations.
      </StepNotice>
    );
  }

  const legacyBanner = showLegacy && legacyNote ? (
    <StepNotice tone="info" title={legacyNote}>
      This lead&apos;s vendors were chosen directly in its quotation. Nothing is needed here unless you want to record new choices.
    </StepNotice>
  ) : null;

  // ---- Read-only view ----
  if (!canSave) {
    return (
      <div className="space-y-3">
        {legacyBanner}
        {plan?.vendorsStatus === "NOT_NEEDED" ? (
          <p className="text-body text-muted-foreground">No vendors needed for this event.</p>
        ) : savedVendors.length > 0 ? (
          <SavedList vendors={savedVendors} guestCount={guestCount} categoryLabels={categoryLabels} />
        ) : (
          !legacyBanner && <StepNotice title="No vendor choices saved yet" />
        )}
      </div>
    );
  }

  // ---- Editable view ----
  const lines = [...selected.entries()].filter(([id]) => byId.has(id));
  const savedIds = new Set(savedVendors.map((v) => v.vendorPackageId));
  const changed =
    notNeeded !== (plan?.vendorsStatus === "NOT_NEEDED") ||
    (!notNeeded &&
      (plan?.vendorsStatus !== "SELECTED" ||
        unavailable.length > 0 ||
        lines.length !== savedIds.size ||
        lines.some(([id, qty]) => !savedIds.has(id) || (savedVendors.find((v) => v.vendorPackageId === id)?.qty ?? null) !== qty)));
  const dirty = changed && !(justSaved !== null && justSaved === serialize(selected, notNeeded));
  const canSubmit = !saving && dirty && (notNeeded || lines.length > 0);
  const isSaved = !!plan?.vendorsSavedAt || justSaved !== null;

  // Running estimate of the chosen lines (catalogue prices, before tax).
  let estimate = 0;
  let anyMin = false;
  let perPlateNoGuests = false;
  for (const [id, qty] of lines) {
    const o = byId.get(id)!;
    estimate += o.customerPrice * planLineQty(o, qty, guestCount);
    if (minApplied(o, qty, guestCount)) anyMin = true;
    if (o.priceUnit === "PER_PLATE" && !(guestCount && guestCount > 0)) perPlateNoGuests = true;
  }

  function toggle(o: QuotePackageOption) {
    setNotNeeded(false);
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(o.id)) next.delete(o.id);
      else next.set(o.id, o.priceUnit === "PER_PLATE" ? null : Math.max(1, o.minPax ?? 1));
      return next;
    });
  }

  function setQty(o: QuotePackageOption, qty: number) {
    const min = Math.max(1, o.minPax ?? 1);
    setSelected((prev) => {
      const next = new Map(prev);
      next.set(o.id, Number.isFinite(qty) ? Math.min(MAX_PACKAGE_QTY, Math.max(min, Math.floor(qty))) : min);
      return next;
    });
  }

  function markNotNeeded(v: boolean) {
    setNotNeeded(v);
    if (v) setSelected(new Map());
  }

  async function save() {
    const snapshot = serialize(selected, notNeeded);
    const payload = {
      notNeeded,
      lines: notNeeded
        ? []
        : lines.map(([vendorPackageId, qty]) => {
            const o = byId.get(vendorPackageId)!;
            return { vendorPackageId, qty: o.priceUnit === "PER_PLATE" ? null : planLineQty(o, qty, guestCount) };
          }),
    };
    pendingRef.current = snapshot;
    setSaving(true);
    try {
      const res = await saveLeadVendorChoices(leadId, payload);
      if (!res.success) {
        pendingRef.current = null;
        toast.error(res.error);
        return;
      }
      setJustSaved(snapshot);
      toast.success(notNeeded ? "Saved: no vendors needed." : `Saved ${payload.lines.length} vendor package${payload.lines.length === 1 ? "" : "s"}.`);
      router.refresh();
    } catch (e) {
      pendingRef.current = null;
      throw e;
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {legacyBanner}

      <p className="text-body text-muted-foreground">
        {venueName ? (
          <>Packages offered at <span className="font-medium text-foreground">{venueName}</span>.</>
        ) : (
          <>No preferred venue on this lead yet, so these are the packages offered at every venue.</>
        )}{" "}
        Prices are today&apos;s; the quotation re-prices from the catalogue.
      </p>

      {/* ---- Catalogue ---- */}
      {notNeeded ? (
        <StepNotice title="No vendors needed">Untick &quot;No vendors needed&quot; below to choose packages.</StepNotice>
      ) : (
        <div className="space-y-2">
          {categories.length > 1 && (
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Filter by category">
              <CategoryChip active={!activeCategory} onClick={() => setCategory(null)} label="All" count={vendorOptions.length} />
              {categories.map(([c, n]) => (
                <CategoryChip
                  key={c}
                  active={activeCategory === c}
                  onClick={() => setCategory(activeCategory === c ? null : c)}
                  label={categoryLabel(c, categoryLabels)}
                  count={n}
                />
              ))}
            </div>
          )}
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search packages, vendors or categories"
              className="pl-9"
              aria-label="Search vendor packages"
            />
          </div>
          {vendorOptions.length === 0 ? (
            <StepNotice title="No vendor packages are offered at this venue yet">
              Packages are added in the Vendors module. You can still mark &quot;No vendors needed&quot;.
            </StepNotice>
          ) : filtered.length === 0 ? (
            <p className="py-4 text-center text-body text-muted-foreground">
              No packages match{query.trim() ? <> &quot;{query.trim()}&quot;</> : " this filter"}.
            </p>
          ) : (
            // Scrolls in place at every width (60% of the screen on phones), so
            // the tray below stays within reach however long the catalogue is.
            <div className="max-h-[min(60svh,28rem)] space-y-4 overflow-y-auto overscroll-contain rounded-xl border p-2 sm:p-3">
              {filtered.map(([cat, opts]) => (
                <section key={cat} className="space-y-1">
                  <h4 className="sticky top-0 z-10 bg-card/95 px-1 py-1 text-meta font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur">
                    {categoryLabel(cat, categoryLabels)} <span className="numeric font-normal">({opts.length})</span>
                  </h4>
                  <ul className="space-y-1">
                    {opts.map((o) => {
                      const on = selected.has(o.id);
                      const qty = selected.get(o.id) ?? null;
                      return (
                        <li
                          key={o.id}
                          className={cn(
                            "rounded-lg border transition-colors",
                            on ? "border-primary/30 bg-primary/5" : "border-transparent hover:bg-muted/50",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => toggle(o)}
                            aria-pressed={on}
                            className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                          >
                            <span
                              className={cn(
                                "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors",
                                on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card",
                              )}
                              aria-hidden
                            >
                              {on && <Check className="size-3.5 animate-check-pop" strokeWidth={3} />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block break-words text-sm font-medium">{o.name}</span>
                              <span className="block break-words text-meta text-muted-foreground">
                                {o.vendorName && o.vendorName !== "—" ? o.vendorName : "Vendor"}
                                {o.minPax ? ` · min ${o.minPax.toLocaleString("en-IN")}` : null}
                              </span>
                            </span>
                            <span className="shrink-0 text-right">
                              <span className="numeric block text-sm font-semibold">{formatINR(o.customerPrice)}</span>
                              <span className="block text-meta text-muted-foreground">{unitLabel(o.priceUnit)}</span>
                            </span>
                          </button>
                          {on && (
                            <ChosenControls
                              option={o}
                              qty={qty}
                              guestCount={guestCount}
                              onQty={(n) => setQty(o, n)}
                              onRemove={() => toggle(o)}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {unavailable.length > 0 && (
        <StepNotice tone="warning" title={`${unavailable.length} saved package${unavailable.length === 1 ? " is" : "s are"} no longer offered here`}>
          {unavailable.map((v) => v.name).join(", ")}. {unavailable.length === 1 ? "It" : "They"} will be removed when you save.
        </StepNotice>
      )}

      {/* ---- Footer tray: running estimate + Save ---- */}
      <div className={TRAY}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-44" aria-live="polite">
            {notNeeded ? (
              <p className="text-sm font-medium">No vendors needed</p>
            ) : lines.length === 0 ? (
              <p className="text-body text-muted-foreground">Nothing chosen yet. Tap a package to add it.</p>
            ) : (
              <p className="break-words text-sm">
                <span className="numeric font-medium">{lines.length}</span> package{lines.length === 1 ? "" : "s"} ·{" "}
                <span className="numeric font-semibold text-foreground">≈ {formatINR(estimate)}</span>{" "}
                <span className="text-meta text-muted-foreground">
                  before tax{anyMin ? " (min applied)" : ""}
                </span>
              </p>
            )}
            {!notNeeded && perPlateNoGuests && (
              <p className="text-meta text-warning">
                Per-plate items need a guest count{" "}
                <a href="#step-2" className="font-medium underline underline-offset-2">
                  (Step 2)
                </a>
                .
              </p>
            )}
          </div>
          {dirty ? (
            <Badge variant="outline" className="border-warning/20 bg-warning/10 font-medium text-warning">
              Unsaved
            </Badge>
          ) : isSaved ? (
            <Badge variant="outline" className="border-success/20 bg-success/10 font-medium text-success">
              <Check /> Saved
            </Badge>
          ) : null}
          <Button id="vendor-save" type="button" onClick={save} disabled={!canSubmit} className="w-full sm:w-auto">
            {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
            Save vendor choices
          </Button>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Checkbox
            id={`vendors-not-needed-${leadId}`}
            checked={notNeeded}
            onCheckedChange={(v) => markNotNeeded(v === true)}
            disabled={saving}
          />
          <Label htmlFor={`vendors-not-needed-${leadId}`} className="text-sm font-normal">
            No vendors needed
          </Label>
        </div>
      </div>
    </div>
  );
}

export function CategoryChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <Button
      type="button"
      size="sm"
      variant={active ? "default" : "outline"}
      aria-pressed={active}
      onClick={onClick}
      className="shrink-0 rounded-full"
    >
      {label}
      <span className={cn("numeric text-meta", active ? "opacity-80" : "text-muted-foreground")}>{count}</span>
    </Button>
  );
}

/** Quantity, remove and line total for a chosen catalogue row (opens below its title). */
export function ChosenControls({
  option: o,
  qty,
  guestCount,
  onQty,
  onRemove,
}: {
  option: QuotePackageOption;
  qty: number | null;
  guestCount: number | null;
  onQty: (n: number) => void;
  onRemove: () => void;
}) {
  const perPlate = o.priceUnit === "PER_PLATE";
  const min = Math.max(1, o.minPax ?? 1);
  const effective = planLineQty(o, qty, guestCount);
  const atMin = minApplied(o, qty, guestCount);
  // Typed text is a draft until blur / Enter, so clearing the box to retype
  // does not snap the quantity to 1.
  const [draft, setDraft] = React.useState<string | null>(null);

  function commit() {
    if (draft === null) return;
    const n = Number.parseInt(draft, 10);
    if (Number.isFinite(n)) onQty(Math.max(min, n));
    setDraft(null);
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 pb-2.5 pl-11">
      {perPlate ? (
        <span className="numeric text-meta text-muted-foreground">
          × {effective.toLocaleString("en-IN")} guests{atMin ? " (minimum)" : ""}
        </span>
      ) : (
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="size-10 sm:size-8"
            aria-label={`Fewer ${o.name}`}
            disabled={effective <= min}
            onClick={() => onQty(effective - 1)}
          >
            <Minus className="size-3.5" />
          </Button>
          <Input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={draft ?? String(effective)}
            onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 6))}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              } else if (e.key === "Escape") {
                setDraft(null);
              }
            }}
            className="numeric h-10 w-16 text-center sm:h-8"
            aria-label={`Quantity of ${o.name}`}
          />
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="size-10 sm:size-8"
            aria-label={`More ${o.name}`}
            onClick={() => onQty(effective + 1)}
          >
            <Plus className="size-3.5" />
          </Button>
          {o.minPax ? <span className="numeric ml-1 text-meta text-muted-foreground">min {o.minPax}</span> : null}
        </div>
      )}
      <span className="numeric ml-auto text-sm font-semibold">{formatINR(o.customerPrice * effective)}</span>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-10 text-muted-foreground sm:size-8"
        aria-label={`Remove ${o.name}`}
        onClick={onRemove}
      >
        <X className="size-4" />
      </Button>
    </div>
  );
}

function SavedList({
  vendors,
  guestCount,
  categoryLabels,
}: {
  vendors: LeadPlanDTO["vendors"];
  guestCount: number | null;
  categoryLabels?: Record<string, string>;
}) {
  const rows = vendors.map((v) => ({ v, qty: planLineQty({ priceUnit: v.priceUnit, minPax: v.minPax }, v.qty, guestCount) }));
  const total = rows.reduce((sum, { v, qty }) => sum + v.unitPrice * qty, 0);
  const anyMin = vendors.some((v) => minApplied(v, v.qty, guestCount));
  return (
    <ul className="divide-y rounded-xl border">
      {rows.map(({ v, qty }) => (
        <li key={v.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-3 py-3">
          <div className="min-w-0 flex-1 basis-48">
            <p className="break-words text-sm font-medium">{v.name}</p>
            <p className="break-words text-meta text-muted-foreground">
              {categoryLabel(v.category, categoryLabels)}
              {v.vendorName ? ` · ${v.vendorName}` : ""}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="numeric text-sm font-semibold">{formatINR(v.unitPrice * qty)}</p>
            <p className="numeric text-meta text-muted-foreground">
              {formatINR(v.unitPrice)} {unitLabel(v.priceUnit)} × {qty.toLocaleString("en-IN")}
            </p>
          </div>
        </li>
      ))}
      <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-muted/30 px-3 py-3">
        <span className="text-sm font-medium">
          Estimate <span className="text-meta font-normal text-muted-foreground">before tax{anyMin ? " (min applied)" : ""}</span>
        </span>
        <span className="numeric text-sm font-semibold">≈ {formatINR(total)}</span>
      </li>
    </ul>
  );
}
