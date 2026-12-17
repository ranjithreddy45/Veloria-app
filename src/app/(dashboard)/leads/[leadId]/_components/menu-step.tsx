"use client";

// ============================================================
// Step 4 (Food Package): with or without food, the food package
// (QUOTE_CATALOG.food, suggested from the lead's veg / non-veg answer), an
// optional negotiated per-plate rate, any number of food-service vendor
// packages (catering, live counters, cakes …), the team's menu notes, and the
// notes shown to the customer (they pre-fill the quotation's notes). No dish
// picks (there is nowhere to store them).
// ------------------------------------------------------------
// Saving writes only the new LeadPlan row through saveLeadMenuChoice;
// nothing happens until the rep presses Save. The quotation builder is
// pre-filled from it.
//
// The running food + food-vendor estimate and Save sit in a footer tray at the
// end of the step (same classes as Step 3). Lines shown on first render (the
// legacy banner, the "lead's answer" hint) stay until unmount, so saving never
// shifts the content under the rep's finger. Until a menu is saved, the
// veg / non-veg filter follows the lead's answer, including an edit made in
// Step 2 on this same page.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Building2Icon, Check, ChefHat, Loader2, Search, UtensilsCrossed } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { cn, formatINR } from "@/lib/utils";
import { QUOTE_CATALOG, type QuotePackageOption } from "@/lib/sales/quotation-calc";
import { saveLeadMenuChoice } from "@/actions/lead-plan.actions";
import { planLineQty, stepVendors } from "@/lib/sales/lead-journey";
import {
  MAX_CUSTOMER_NOTES,
  MAX_FOOD_VENDOR_LINES,
  MAX_PACKAGE_QTY,
  MAX_PLAN_HALL_HOURS,
  MIN_PLAN_HALL_HOURS,
  isCateringCategory,
  isFoodVendorCategory,
} from "@/schemas/lead-plan.schema";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { JourneyCateringPackage, LeadPlanDTO } from "@/lib/sales/lead-journey.types";
import { StepNotice } from "./lead-step-section";
import { CategoryChip, ChosenControls, categoryLabel, minApplied, unitLabel } from "./vendor-step";

export interface MenuStepProps {
  leadId: string;
  /** getQuotePackageOptions(lead.preferredVenueId). Only the food-service ones are used here. */
  options: QuotePackageOption[];
  plan: LeadPlanDTO | null;
  /** loadLeadJourney().cateringPackage: an older plan's single caterer, looked up live. */
  cateringPackage?: JourneyCateringPackage | null;
  /** Category key -> label (listVendorCategories). */
  categoryLabels?: Record<string, string>;
  guestCount: number | null;
  /** Lead.vegNonVeg: the lead form's "Veg" | "Non Veg" | "Both" | "Custom" | "None" (older free text tolerated). */
  vegNonVeg: string | null;
  /** access.canReadQuotes. False: "No access". */
  canRead: boolean;
  /** access.canSaveChoices. False: read-only view. */
  canSave: boolean;
  /** Old lead: e.g. "Covered in quotation VG-Q-0012". */
  legacyNote?: string | null;
}

type Mode = "WITH_FOOD" | "HALL_ONLY";
type Diet = "veg" | "nonveg" | "all";

const MAX_NOTES = 2000;
/** Show the search box and category chips once the food vendor list is this long. */
const SEARCH_FROM = 8;

/**
 * Which food packages to show first, from the lead's answer (the lead form
 * offers Veg / Non Veg / Both / Custom / None). "None" and "Custom" are
 * checked first: "none" contains "non" and must not read as non-veg.
 */
function dietFrom(vegNonVeg: string | null | undefined): Diet {
  const v = (vegNonVeg ?? "").trim().toLowerCase();
  if (!v) return "all";
  if (/\bnone\b/.test(v) || v.includes("custom")) return "all";
  if (v.includes("both")) return "all";
  if (v.includes("non")) return "nonveg";
  if (v.includes("veg") || v.includes("jain")) return "veg";
  return "all";
}

/** Chosen food vendor packages: id -> units (null = per plate, follows guests). Insertion order = row order. */
type Chosen = Map<string, number | null>;

interface FormState {
  mode: Mode | null;
  foodPackageId: string | null;
  override: string;
  vendors: Chosen;
  notes: string;
  customerNotes: string;
  /** Hall-only: per-hour charge ("" = not chosen) and hours. */
  hallRate: string;
  hallHours: string;
}

/** The saved food vendors: Step 4's rows, or an older plan's single caterer. */
function savedFoodVendors(plan: LeadPlanDTO | null): Chosen {
  const m: Chosen = new Map();
  if (!plan || !plan.menuStatus) return m;
  for (const v of stepVendors(plan.vendors, "food")) m.set(v.vendorPackageId, v.qty);
  if (plan.cateringPackageId && !m.has(plan.cateringPackageId)) m.set(plan.cateringPackageId, null);
  return m;
}

function initialState(plan: LeadPlanDTO | null, vegNonVeg: string | null): FormState {
  if (plan?.menuStatus) {
    return {
      mode: plan.menuStatus === "NOT_NEEDED" || plan.foodMode === "HALL_ONLY" ? "HALL_ONLY" : "WITH_FOOD",
      foodPackageId: plan.foodPackageId,
      override: plan.foodPerPlateOverride != null ? String(plan.foodPerPlateOverride) : "",
      vendors: savedFoodVendors(plan),
      notes: plan.menuNotes ?? "",
      customerNotes: plan.customerNotes ?? "",
      hallRate: plan.hallRate != null ? String(plan.hallRate) : "",
      hallHours: String(plan.hallHours ?? MIN_PLAN_HALL_HOURS),
    };
  }
  // Nothing is pre-ticked: a pre-selected Veloria food package was easy to
  // leave on next to a caterer, and the quote then charged food twice. The
  // lead's veg / non-veg answer still filters the list.
  void vegNonVeg;
  return {
    mode: null,
    foodPackageId: null,
    override: "",
    vendors: new Map(),
    notes: plan?.menuNotes ?? "",
    customerNotes: plan?.customerNotes ?? "",
    hallRate: "",
    hallHours: String(MIN_PLAN_HALL_HOURS),
  };
}

function vendorsKey(m: Chosen): string {
  return [...m]
    .map(([id, q]) => `${id}:${q ?? "-"}`)
    .sort()
    .join("|");
}

/** Fingerprint of what Save would send (for the refresh guard and "just saved"). */
function fingerprint(f: FormState): string {
  return JSON.stringify(
    f.mode === "HALL_ONLY"
      ? [f.mode, f.hallRate, f.hallHours.trim() || String(MIN_PLAN_HALL_HOURS), vendorsKey(f.vendors), f.notes.trim(), f.customerNotes.trim()]
      : [f.mode, f.foodPackageId, f.override.trim(), vendorsKey(f.vendors), f.notes.trim(), f.customerNotes.trim()],
  );
}

/** Classes shared with the Step 3 tray (bleeds to the section's px-4 / sm:px-6 edges). */
const TRAY = "-mx-4 -mb-4 border-t bg-muted/30 px-4 py-3 sm:-mx-6 sm:px-6";

function same(a: FormState, b: FormState): boolean {
  return fingerprint(a) === fingerprint(b);
}

export function MenuStep({
  leadId,
  options,
  plan,
  cateringPackage,
  categoryLabels,
  guestCount,
  vegNonVeg,
  canRead,
  canSave,
  legacyNote,
}: MenuStepProps) {
  const router = useRouter();
  const [form, setForm] = React.useState<FormState>(() => initialState(plan, vegNonVeg));
  const [diet, setDiet] = React.useState<Diet>(() => dietFrom(vegNonVeg));
  const [saving, setSaving] = React.useState(false);
  // The fingerprint just saved, until the refreshed plan arrives (keeps the
  // tray on "Saved" and Save disabled in between).
  const [justSaved, setJustSaved] = React.useState<string | null>(null);
  // Decided once, so these lines do not vanish after the first save and shift
  // everything below them.
  const [showLegacy] = React.useState(() => !!legacyNote && !plan?.menuStatus);
  // Once shown, the "Lead's answer" line stays (it may also appear when the
  // answer is first filled in Step 2, which is above this step).
  const [showAnswer, setShowAnswer] = React.useState(() => !!vegNonVeg && !plan?.menuStatus);
  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState<string | null>(null);

  // The lead's veg / non-veg answer changed on this page (Step 2's inline
  // editor): while no menu is saved, follow it: the filter, and the suggested
  // package if the rep hasn't picked anything themselves (adjusting state
  // while rendering, not in an effect).
  const [seenVeg, setSeenVeg] = React.useState(vegNonVeg);
  if (seenVeg !== vegNonVeg) {
    setSeenVeg(vegNonVeg);
    if (!plan?.menuStatus) {
      setDiet(dietFrom(vegNonVeg));
      if (vegNonVeg) setShowAnswer(true);
      const before = initialState(plan, seenVeg);
      if (same(form, before)) setForm(initialState(plan, vegNonVeg));
    }
  }

  // Latest local form, readable from the re-sync effect below.
  const live = React.useRef(form);
  React.useEffect(() => {
    live.current = form;
  });
  // Fingerprint sent by the save in flight (null = nothing pending).
  const pendingRef = React.useRef<string | null>(null);

  // Re-sync after a save + router.refresh() brings a new plan down, unless the
  // rep changed something while it was in flight (their newer edits win).
  const planKey = `${plan?.menuStatus ?? ""}|${plan?.menuSavedAt ?? ""}`;
  const lastKey = React.useRef(planKey);
  React.useEffect(() => {
    if (lastKey.current === planKey) return;
    lastKey.current = planKey;
    const pending = pendingRef.current;
    pendingRef.current = null;
    setJustSaved(null);
    if (pending !== null && fingerprint(live.current) !== pending) return;
    setForm(initialState(plan, vegNonVeg));
  }, [planKey, plan, vegNonVeg]);

  // "Without food" means no Veloria per-plate package; caterers, cakes,
  // live counters and drinks can still come from vendors.
  const hallOnly = form.mode === "HALL_ONLY";
  const foodOptions = React.useMemo(() => options.filter((o) => isFoodVendorCategory(o.category)), [options]);
  const optionById = React.useMemo(() => new Map(foodOptions.map((o) => [o.id, o])), [foodOptions]);
  const foodCategories = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of foodOptions) counts.set(o.category, (counts.get(o.category) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => categoryLabel(a[0], categoryLabels).localeCompare(categoryLabel(b[0], categoryLabels)));
  }, [foodOptions, categoryLabels]);

  if (!canRead) {
    return (
      <StepNotice title="No access">
        Menu choices are visible to roles that can read quotations.
      </StepNotice>
    );
  }

  const legacyBanner = showLegacy && legacyNote ? (
    <StepNotice tone="info" title={legacyNote}>
      This lead&apos;s food was set directly in its quotation. Nothing is needed here unless you want to record a new choice.
    </StepNotice>
  ) : null;

  // Saved food vendors no longer offered at this venue: listed, dropped on save.
  const savedChosen = savedFoodVendors(plan);
  const savedGone = [...savedChosen.keys()].filter((id) => !optionById.has(id));
  const goneNames = savedGone.map(
    (id) =>
      plan?.vendors.find((v) => v.vendorPackageId === id)?.name ??
      (cateringPackage && cateringPackage.id === id ? cateringPackage.name : "A saved package"),
  );

  // ---- Read-only view ----
  if (!canSave) {
    return (
      <div className="space-y-3">
        {legacyBanner}
        {plan?.menuStatus ? (
          <SavedMenu
            plan={plan}
            cateringPackage={cateringPackage ?? null}
            guestCount={guestCount}
            categoryLabels={categoryLabels}
          />
        ) : (
          !legacyBanner && <StepNotice title="No food package saved yet" />
        )}
      </div>
    );
  }

  // ---- Editable view ----
  const saved = initialState(plan, vegNonVeg);
  const overrideNum = form.override.trim() === "" ? null : Number(form.override);
  const overrideInvalid = overrideNum !== null && (!Number.isFinite(overrideNum) || overrideNum <= 0 || overrideNum > 100_000);
  // Only packages still offered here count (and get saved).
  const lines = [...form.vendors.entries()].filter(([id]) => optionById.has(id));
  const tooMany = lines.length > MAX_FOOD_VENDOR_LINES;
  const withFoodValid = !!form.foodPackageId || lines.length > 0;
  const hallRateNum = form.hallRate ? Number(form.hallRate) : null;
  const hallHoursNum = form.hallHours.trim() === "" ? MIN_PLAN_HALL_HOURS : Number(form.hallHours);
  const hallHoursInvalid =
    !Number.isInteger(hallHoursNum) || hallHoursNum < MIN_PLAN_HALL_HOURS || hallHoursNum > MAX_PLAN_HALL_HOURS;
  const hallTotal = hallRateNum && !hallHoursInvalid ? hallRateNum * hallHoursNum : null;
  // A Veloria food package next to a catering package: the quote charges both.
  const doubleFood =
    form.mode === "WITH_FOOD" && !!form.foodPackageId && lines.some(([id]) => isCateringCategory(optionById.get(id)?.category));
  const valid =
    (form.mode === "HALL_ONLY" && hallRateNum != null && !hallHoursInvalid) ||
    (form.mode === "WITH_FOOD" && withFoodValid && !overrideInvalid && !(overrideNum !== null && !form.foodPackageId));
  const changed = !plan?.menuStatus || !same(form, saved) || savedGone.length > 0;
  const dirty = changed && !(justSaved !== null && justSaved === fingerprint(form));
  const canSubmit =
    !saving &&
    valid &&
    dirty &&
    !tooMany &&
    form.notes.length <= MAX_NOTES &&
    form.customerNotes.length <= MAX_CUSTOMER_NOTES;
  const isSaved = !!plan?.menuSavedAt || justSaved !== null;

  const pkg = QUOTE_CATALOG.food.find((f) => f.id === form.foodPackageId) ?? null;
  const rate = overrideNum && !overrideInvalid ? overrideNum : pkg?.perPlate ?? null;
  const guests = guestCount && guestCount > 0 ? guestCount : null;
  const foodList = QUOTE_CATALOG.food.filter((f) => diet === "all" || f.veg === (diet === "veg"));

  // Running estimate (before tax). Vendor lines use the same quantity rule the
  // quotation prefill uses (planLineQty: guests for per-plate, with the
  // package minimum).
  const foodTotal = form.mode === "WITH_FOOD" && form.foodPackageId && rate && guests ? rate * guests : null;
  let vendorsTotal = 0;
  let vendorsPerPlate = false;
  let anyMin = false;
  for (const [id, qty] of lines) {
    const o = optionById.get(id)!;
    vendorsTotal += o.customerPrice * planLineQty(o, qty, guests);
    if (o.priceUnit === "PER_PLATE") vendorsPerPlate = true;
    if (minApplied(o, qty, guests)) anyMin = true;
  }
  const needsGuests = !guests && ((form.mode === "WITH_FOOD" && !!(form.foodPackageId && rate)) || vendorsPerPlate);
  const grandTotal = needsGuests ? null : (foodTotal ?? 0) + vendorsTotal + (hallOnly ? hallTotal ?? 0 : 0);

  // The list: grouped by category, filtered by the chips / search when long.
  const showSearch = foodOptions.length >= SEARCH_FROM;
  const activeCategory = category && foodCategories.some(([c]) => c === category) ? category : null;
  const q = query.trim().toLowerCase();
  const groups = new Map<string, QuotePackageOption[]>();
  for (const o of foodOptions) {
    if (activeCategory && o.category !== activeCategory) continue;
    if (q && ![o.name, o.vendorName, categoryLabel(o.category, categoryLabels)].some((x) => x?.toLowerCase().includes(q))) continue;
    const g = groups.get(o.category) ?? [];
    g.push(o);
    groups.set(o.category, g);
  }
  const grouped = [...groups.entries()].sort((a, b) =>
    categoryLabel(a[0], categoryLabels).localeCompare(categoryLabel(b[0], categoryLabels)),
  );

  function patch(p: Partial<FormState>) {
    setForm((f) => ({ ...f, ...p }));
  }

  function foodVendorLines() {
    return lines.map(([vendorPackageId, qty]) => {
      const o = optionById.get(vendorPackageId)!;
      return { vendorPackageId, qty: o.priceUnit === "PER_PLATE" ? null : planLineQty(o, qty, guests) };
    });
  }

  function toggleVendor(o: QuotePackageOption) {
    setForm((f) => {
      const next: Chosen = new Map(f.vendors);
      if (next.has(o.id)) next.delete(o.id);
      else if ([...next.keys()].filter((id) => optionById.has(id)).length >= MAX_FOOD_VENDOR_LINES) return f;
      else next.set(o.id, o.priceUnit === "PER_PLATE" ? null : Math.max(1, o.minPax ?? 1));
      return { ...f, vendors: next };
    });
  }

  function setVendorQty(o: QuotePackageOption, qty: number) {
    const min = Math.max(1, o.minPax ?? 1);
    setForm((f) => {
      const next: Chosen = new Map(f.vendors);
      next.set(o.id, Number.isFinite(qty) ? Math.min(MAX_PACKAGE_QTY, Math.max(min, Math.floor(qty))) : min);
      return { ...f, vendors: next };
    });
  }

  async function save() {
    const snapshot = fingerprint(form);
    pendingRef.current = snapshot;
    setSaving(true);
    try {
      const notes = form.notes.trim() || null;
      const customerNotes = form.customerNotes.trim() || null;
      const res =
        form.mode === "HALL_ONLY"
          ? await saveLeadMenuChoice(leadId, {
              notNeeded: true,
              foodMode: "HALL_ONLY",
              hallRate: hallRateNum,
              hallHours: hallHoursNum,
              foodVendorLines: foodVendorLines(),
              menuNotes: notes,
              customerNotes,
            })
          : await saveLeadMenuChoice(leadId, {
              notNeeded: false,
              foodMode: "WITH_FOOD",
              foodPackageId: form.foodPackageId,
              foodPerPlateOverride: form.foodPackageId ? overrideNum : null,
              foodVendorLines: foodVendorLines(),
              menuNotes: notes,
              customerNotes,
            });
      if (!res.success) {
        pendingRef.current = null;
        toast.error(res.error);
        return;
      }
      setJustSaved(snapshot);
      toast.success(form.mode === "HALL_ONLY" ? "Saved: hall only." : "Food package saved.");
      router.refresh();
    } catch (e) {
      pendingRef.current = null;
      throw e;
    } finally {
      setSaving(false);
    }
  }

  const vendorList = (
    <div className="space-y-2">
      <div className="space-y-0.5">
        <p className="text-meta font-medium uppercase tracking-wide text-muted-foreground">
          Food vendor packages <span className="normal-case tracking-normal">(optional, up to {MAX_FOOD_VENDOR_LINES})</span>
        </p>
        <p className="text-meta text-muted-foreground">
          {hallOnly
            ? "The hall is charged by the hour. A caterer, cake, live counters or drinks can still be added."
            : "Catering, live counters, cakes and other food services."}
        </p>
      </div>
      {foodOptions.length === 0 ? (
        <p className="text-body text-muted-foreground">
          {hallOnly ? "No cakes, live counters or drinks are offered at this venue." : "No food vendor packages are offered at this venue."}
        </p>
      ) : (
        <>
          {showSearch && foodCategories.length > 1 && (
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Filter food vendors by category">
              <CategoryChip active={!activeCategory} onClick={() => setCategory(null)} label="All" count={foodOptions.length} />
              {foodCategories.map(([c, n]) => (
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
          {showSearch && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search caterers, counters, cakes…"
                className="pl-9"
                aria-label="Search food vendor packages"
              />
            </div>
          )}
          {grouped.length === 0 ? (
            <p className="py-4 text-center text-body text-muted-foreground">
              No packages match{q ? <> &quot;{query.trim()}&quot;</> : " this filter"}.
            </p>
          ) : (
            <div className="max-h-[min(60svh,28rem)] space-y-4 overflow-y-auto overscroll-contain rounded-xl border p-2 sm:p-3">
              {grouped.map(([cat, opts]) => (
                <section key={cat} className="space-y-1">
                  <h4 className="sticky top-0 z-10 bg-card/95 px-1 py-1 text-meta font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur">
                    {categoryLabel(cat, categoryLabels)} <span className="numeric font-normal">({opts.length})</span>
                  </h4>
                  <ul className="space-y-1">
                    {opts.map((o) => {
                      const on = form.vendors.has(o.id);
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
                            onClick={() => toggleVendor(o)}
                            aria-pressed={on}
                            disabled={saving}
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
                                {o.inHouseCatering ? " · in-house" : null}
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
                              qty={form.vendors.get(o.id) ?? null}
                              guestCount={guests}
                              onQty={(n) => setVendorQty(o, n)}
                              onRemove={() => toggleVendor(o)}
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
        </>
      )}
      {lines.some(([id]) => optionById.get(id)?.inHouseCatering) && (
        <Badge variant="outline" className="gap-1 border-amber-200 bg-amber-100 font-medium text-amber-800">
          <ChefHat /> Includes the hall&apos;s in-house caterer
        </Badge>
      )}
      {savedGone.length > 0 && (
        <p className="text-meta text-warning">
          No longer offered here, removed when you save: {goneNames.join(", ")}.
        </p>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      {legacyBanner}

      {/* ---- With / without food ---- */}
      <div className="space-y-2">
        <p className="text-meta font-medium uppercase tracking-wide text-muted-foreground">Food</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="With or without food">
          <ModeCard
            active={form.mode === "WITH_FOOD"}
            onClick={() => patch({ mode: "WITH_FOOD" })}
            icon={<UtensilsCrossed className="size-4" />}
            title="With food"
            hint="Food package and / or food vendors"
            disabled={saving}
          />
          <ModeCard
            active={form.mode === "HALL_ONLY"}
            onClick={() => patch({ mode: "HALL_ONLY" })}
            icon={<Building2Icon className="size-4" />}
            title="Without food"
            hint="Hall only, charged by the hour"
            disabled={saving}
          />
        </div>
      </div>

      {form.mode === "WITH_FOOD" && (
        <>
          {/* ---- Food package ---- */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-meta font-medium uppercase tracking-wide text-muted-foreground">Food package</p>
              <SegmentedControl<Diet>
                size="sm"
                ariaLabel="Show veg or non-veg packages"
                value={diet}
                onChange={setDiet}
                options={[
                  { value: "veg", label: "Veg" },
                  { value: "nonveg", label: "Non-veg" },
                  { value: "all", label: "All" },
                ]}
              />
            </div>
            {showAnswer && vegNonVeg && (
              <p className="text-meta text-muted-foreground">Lead&apos;s answer: {vegNonVeg}.</p>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Food package">
              {foodList.map((f) => {
                const on = form.foodPackageId === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={saving}
                    onClick={() => patch({ foodPackageId: on ? null : f.id, ...(on ? { override: "" } : {}) })}
                    className={cn(
                      "flex items-start gap-3 rounded-xl border px-3 py-3 text-left transition-colors",
                      on ? "border-primary/30 bg-primary/5 ring-2 ring-primary/15" : "hover:bg-muted/50",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-1 size-2.5 shrink-0 rounded-full",
                        f.veg ? "bg-emerald-500" : "bg-rose-500",
                      )}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-sm font-medium">{f.label}</span>
                      <span className="block text-meta text-muted-foreground">{f.veg ? "Veg" : "Non-veg"}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="numeric block text-sm font-semibold">{formatINR(f.perPlate)}</span>
                      <span className="block text-meta text-muted-foreground">per plate</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {form.foodPackageId && !foodList.some((f) => f.id === form.foodPackageId) && pkg && (
              <p className="text-meta text-muted-foreground">
                Chosen: <span className="font-medium text-foreground">{pkg.label}</span> (switch the filter to see it).
              </p>
            )}
          </div>

          {/* ---- Per-plate override ---- */}
          {form.foodPackageId && (
            <div className="space-y-1.5">
              <Label htmlFor={`menu-override-${leadId}`} className="text-xs">
                Negotiated per-plate rate <span className="text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id={`menu-override-${leadId}`}
                type="number"
                inputMode="decimal"
                min={1}
                step="1"
                value={form.override}
                onChange={(e) => patch({ override: e.target.value })}
                placeholder={pkg ? String(pkg.perPlate) : ""}
                className="numeric w-full sm:max-w-48"
                disabled={saving}
                aria-invalid={overrideInvalid || undefined}
              />
              {overrideInvalid && <p className="text-meta text-destructive">Enter a rate above 0.</p>}
            </div>
          )}

          {vendorList}

          {doubleFood && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-meta text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              Food will be charged twice: the Veloria food package and the catering package below both go on the quote.
              Untick one, unless the catering package is an add-on (e.g. welcome drinks).
            </p>
          )}

          {!withFoodValid && (
            <p className="text-meta text-warning">
              Choose a food package or a food vendor package, or pick &quot;Without food&quot;.
            </p>
          )}
        </>
      )}

      {form.mode === "HALL_ONLY" && (
        <>
          {/* ---- Hall charge (per hour) ---- */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs">
                Hall charge (per hour) <span className="text-destructive">*</span>
              </Label>
              <Select value={form.hallRate || undefined} onValueChange={(v) => patch({ hallRate: v })} disabled={saving}>
                <SelectTrigger aria-label="Hall charge per hour">
                  <SelectValue placeholder="Choose the hall charge" />
                </SelectTrigger>
                <SelectContent>
                  {QUOTE_CATALOG.hallRates.map((r) => (
                    <SelectItem key={r} value={String(r)}>
                      {formatINR(r)} per hour
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`menu-hall-hours-${leadId}`} className="text-xs">
                Hours <span className="text-muted-foreground">(min {MIN_PLAN_HALL_HOURS})</span>
              </Label>
              <Input
                id={`menu-hall-hours-${leadId}`}
                type="number"
                inputMode="numeric"
                min={MIN_PLAN_HALL_HOURS}
                max={MAX_PLAN_HALL_HOURS}
                value={form.hallHours}
                onChange={(e) => patch({ hallHours: e.target.value })}
                placeholder={String(MIN_PLAN_HALL_HOURS)}
                disabled={saving}
                aria-invalid={hallHoursInvalid || undefined}
              />
            </div>
            {hallHoursInvalid && (
              <p className="text-meta text-warning sm:col-span-2">
                Hours must be a whole number from {MIN_PLAN_HALL_HOURS} to {MAX_PLAN_HALL_HOURS}.
              </p>
            )}
            {!form.hallRate && (
              <p className={`text-meta sm:col-span-2 ${dirty ? "text-warning" : "text-muted-foreground"}`}>
                Choose the hall charge agreed with the customer; it goes into the quotation.
              </p>
            )}
          </div>
          {vendorList}
        </>
      )}

      {/* ---- Notes for the customer (pre-fill the quotation's notes) ---- */}
      {form.mode && (
        <div className="space-y-1.5">
          <Label htmlFor={`menu-customer-notes-${leadId}`} className="text-xs">
            Notes &amp; details <span className="text-muted-foreground">(shown to the customer)</span>
          </Label>
          <p className="text-meta text-muted-foreground">
            These go on the quotation the customer sees. Don&apos;t include internal-only remarks here.
          </p>
          <Textarea
            id={`menu-customer-notes-${leadId}`}
            value={form.customerNotes}
            onChange={(e) => patch({ customerNotes: e.target.value })}
            placeholder="Notes for the customer (e.g. inclusions, terms, special arrangements)…"
            rows={3}
            maxLength={MAX_CUSTOMER_NOTES}
            disabled={saving}
          />
        </div>
      )}

      {/* ---- Team notes ---- */}
      {form.mode && (
        <div className="space-y-1.5">
          <Label htmlFor={`menu-notes-${leadId}`} className="text-xs">
            Menu notes for the team <span className="text-muted-foreground">(not shown to the customer)</span>
          </Label>
          <Textarea
            id={`menu-notes-${leadId}`}
            value={form.notes}
            onChange={(e) => patch({ notes: e.target.value })}
            placeholder="Dishes the client asked for, dietary needs, counters…"
            rows={3}
            maxLength={MAX_NOTES}
            disabled={saving}
          />
        </div>
      )}

      {/* ---- Footer tray: running estimate + Save ---- */}
      <div className={TRAY}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-44 space-y-0.5" aria-live="polite">
            {form.mode === null ? (
              <p className="text-body text-muted-foreground">Choose with or without food.</p>
            ) : form.mode === "HALL_ONLY" ? (
              <>
                <p className="numeric break-words text-sm font-medium">
                  Hall only
                  {hallRateNum ? (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      · {formatINR(hallRateNum)}/hr × {hallHoursInvalid ? "?" : hallHoursNum} h
                      {hallTotal != null ? (
                        <>
                          {" "}= <span className="font-medium text-foreground">{formatINR(hallTotal)}</span>
                        </>
                      ) : null}
                    </span>
                  ) : (
                    <span className="font-normal text-muted-foreground"> · choose the hall charge</span>
                  )}
                </p>
                {lines.length > 0 ? (
                  <p className="numeric break-words text-meta text-muted-foreground">
                    + {lines.length} food vendor package{lines.length === 1 ? "" : "s"}
                    {!needsGuests ? (
                      <>
                        {" "}
                        <span className="font-medium text-foreground">{formatINR(vendorsTotal)}</span>
                      </>
                    ) : null}
                  </p>
                ) : null}
                {lines.length > 0 && hallTotal != null && grandTotal != null ? (
                  <p className="break-words text-sm">
                    Total <span className="numeric font-semibold text-foreground">≈ {formatINR(grandTotal)}</span>{" "}
                    <span className="text-meta text-muted-foreground">before tax</span>
                  </p>
                ) : null}
              </>
            ) : (
              <>
                {form.foodPackageId && rate ? (
                  <p className="numeric break-words text-meta text-muted-foreground">
                    Food ≈ {formatINR(rate)}
                    {guests ? (
                      <>
                        {" "}× {guests.toLocaleString("en-IN")} = <span className="font-medium text-foreground">{formatINR(rate * guests)}</span>
                      </>
                    ) : (
                      " per plate"
                    )}
                  </p>
                ) : null}
                {lines.length > 0 ? (
                  <p className="numeric break-words text-meta text-muted-foreground">
                    + {lines.length} food vendor package{lines.length === 1 ? "" : "s"}
                    {!needsGuests ? (
                      <>
                        {" "}
                        <span className="font-medium text-foreground">{formatINR(vendorsTotal)}</span>
                      </>
                    ) : null}
                  </p>
                ) : null}
                {grandTotal != null && grandTotal > 0 ? (
                  <p className="break-words text-sm">
                    Total <span className="numeric font-semibold text-foreground">≈ {formatINR(grandTotal)}</span>{" "}
                    <span className="text-meta text-muted-foreground">before tax{anyMin ? " (min applied)" : ""}</span>
                  </p>
                ) : null}
                {needsGuests && (
                  <p className="text-meta text-warning">
                    Add a guest count{" "}
                    <a href="#step-2" className="font-medium underline underline-offset-2">
                      (Step 2)
                    </a>{" "}
                    to see the food total.
                  </p>
                )}
              </>
            )}
          </div>
          {dirty && form.mode !== null ? (
            <Badge variant="outline" className="border-warning/20 bg-warning/10 font-medium text-warning">
              Unsaved
            </Badge>
          ) : !dirty && isSaved ? (
            <Badge variant="outline" className="border-success/20 bg-success/10 font-medium text-success">
              <Check /> Saved
            </Badge>
          ) : null}
          <Button id="menu-save" type="button" onClick={save} disabled={!canSubmit} className="w-full sm:w-auto">
            {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
            Save food package
          </Button>
        </div>
      </div>
    </div>
  );
}

function ModeCard({
  active,
  onClick,
  icon,
  title,
  hint,
  disabled,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  hint: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex items-start gap-3 rounded-xl border px-3 py-3 text-left transition-colors",
        active ? "border-primary/30 bg-primary/5 ring-2 ring-primary/15" : "hover:bg-muted/50",
      )}
    >
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-lg",
          active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
        )}
        aria-hidden
      >
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-meta text-muted-foreground">{hint}</span>
      </span>
    </button>
  );
}

function SavedMenu({
  plan,
  cateringPackage,
  guestCount,
  categoryLabels,
}: {
  plan: LeadPlanDTO;
  cateringPackage: JourneyCateringPackage | null;
  guestCount: number | null;
  categoryLabels?: Record<string, string>;
}) {
  const customerNotes = plan.customerNotes ? (
    <div className="min-w-0 sm:col-span-2">
      <dt className="text-meta uppercase tracking-wide text-muted-foreground">Notes &amp; details (shown to the customer)</dt>
      <dd className="whitespace-pre-wrap break-words text-body">{plan.customerNotes}</dd>
    </div>
  ) : null;
  const teamNotes = plan.menuNotes ? (
    <div className="min-w-0 sm:col-span-2">
      <dt className="text-meta uppercase tracking-wide text-muted-foreground">Menu notes for the team</dt>
      <dd className="whitespace-pre-wrap break-words text-body text-muted-foreground">{plan.menuNotes}</dd>
    </div>
  ) : null;

  const guests = guestCount && guestCount > 0 ? guestCount : null;

  // Step 4's vendor rows, or an older plan's single caterer.
  const rows = stepVendors(plan.vendors, "food").map((v) => ({
    key: v.id,
    name: v.name,
    sub: [categoryLabel(v.category, categoryLabels), v.vendorName].filter(Boolean).join(" · "),
    unitPrice: v.unitPrice,
    priceUnit: v.priceUnit,
    qty: planLineQty({ priceUnit: v.priceUnit, minPax: v.minPax }, v.qty, guests),
    note: null as string | null,
  }));
  if (plan.cateringPackageId && !rows.some((r) => r.key === plan.cateringPackageId)) {
    rows.push({
      key: plan.cateringPackageId,
      name: cateringPackage?.name ?? "Saved caterer not found",
      sub: ["Catering", cateringPackage?.vendorName].filter(Boolean).join(" · "),
      unitPrice: cateringPackage?.customerPrice ?? 0,
      priceUnit: cateringPackage?.priceUnit ?? null,
      qty: planLineQty({ priceUnit: cateringPackage?.priceUnit ?? null, minPax: null }, null, guests),
      note: cateringPackage && !cateringPackage.available ? "no longer offered" : null,
    });
  }
  const vendorRows = (
      <div className="min-w-0 sm:col-span-2">
        <dt className="text-meta uppercase tracking-wide text-muted-foreground">Food vendor packages</dt>
        <dd>
          {rows.length === 0 ? (
            <span className="text-sm font-medium">None</span>
          ) : (
            <ul className="mt-1 divide-y rounded-xl border">
              {rows.map((r) => (
                <li key={r.key} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-3 py-2.5">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="break-words text-sm font-medium">
                      {r.name}
                      {r.note && <span className="font-normal text-warning"> ({r.note})</span>}
                    </p>
                    {r.sub && <p className="break-words text-meta text-muted-foreground">{r.sub}</p>}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="numeric text-sm font-semibold">{formatINR(r.unitPrice * r.qty)}</p>
                    <p className="numeric text-meta text-muted-foreground">
                      {formatINR(r.unitPrice)} {unitLabel(r.priceUnit)} × {r.qty.toLocaleString("en-IN")}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </dd>
      </div>
  );

  const vendorsSum = rows.reduce((sum, r) => sum + r.unitPrice * r.qty, 0);
  const hallOnlyTotal =
    !guests && rows.some((r) => r.priceUnit === "PER_PLATE")
      ? null
      : (plan.hallRate ? plan.hallRate * (plan.hallHours ?? 4) : 0) + vendorsSum;
  if (plan.menuStatus === "NOT_NEEDED" || plan.foodMode === "HALL_ONLY") {
    return (
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 sm:col-span-2">
          <dt className="text-meta uppercase tracking-wide text-muted-foreground">Without food (hall only)</dt>
          <dd className="numeric break-words text-sm font-medium">
            {plan.hallRate ? (
              <>
                Hall {formatINR(plan.hallRate)} per hour × {plan.hallHours ?? 4} h
                <span className="font-normal text-muted-foreground"> = {formatINR(plan.hallRate * (plan.hallHours ?? 4))}</span>
              </>
            ) : (
              "Hall charge not chosen yet"
            )}
          </dd>
        </div>
        {rows.length > 0 && vendorRows}
        {customerNotes}
        {teamNotes}
        {hallOnlyTotal != null && hallOnlyTotal > 0 && rows.length > 0 && (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-muted/30 px-3 py-2.5 sm:col-span-2">
            <dt className="text-sm font-medium">
              Estimate <span className="text-meta font-normal text-muted-foreground">hall + food vendors, before tax</span>
            </dt>
            <dd className="numeric text-sm font-semibold">≈ {formatINR(hallOnlyTotal)}</dd>
          </div>
        )}
      </dl>
    );
  }
  const pkg = QUOTE_CATALOG.food.find((f) => f.id === plan.foodPackageId) ?? null;
  const rate = plan.foodPerPlateOverride ?? pkg?.perPlate ?? null;

  const perPlateNoGuests = !guests && (rate != null || rows.some((r) => r.priceUnit === "PER_PLATE"));
  const foodTotal = rate != null && guests ? rate * guests : 0;
  const total = perPlateNoGuests ? null : foodTotal + rows.reduce((sum, r) => sum + r.unitPrice * r.qty, 0);

  return (
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="min-w-0 sm:col-span-2">
        <dt className="text-meta uppercase tracking-wide text-muted-foreground">Food package</dt>
        <dd className="break-words text-sm font-medium">
          {plan.foodPackageLabel ?? "None"}
          {rate != null && (
            <span className="numeric font-normal text-muted-foreground">
              {" "}
              · {formatINR(rate)} per plate{plan.foodPerPlateOverride != null ? " (negotiated)" : ""}
              {guests ? ` × ${guests.toLocaleString("en-IN")}` : ""}
            </span>
          )}
        </dd>
      </div>
      {vendorRows}
      {customerNotes}
      {teamNotes}
      {total != null && total > 0 && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-muted/30 px-3 py-2.5 sm:col-span-2">
          <dt className="text-sm font-medium">
            Estimate <span className="text-meta font-normal text-muted-foreground">food + food vendors, before tax</span>
          </dt>
          <dd className="numeric text-sm font-semibold">≈ {formatINR(total)}</dd>
        </div>
      )}
    </dl>
  );
}
