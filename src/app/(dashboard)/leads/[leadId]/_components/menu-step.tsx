"use client";

// ============================================================
// Step 4 (Menu Selection): with or without food, the food package
// (QUOTE_CATALOG.food, suggested from the lead's veg / non-veg answer), an
// optional negotiated per-plate rate, an optional catering vendor package,
// and menu notes. No dish picks (there is nowhere to store them).
// ------------------------------------------------------------
// Saving writes only the new LeadPlan row through saveLeadMenuChoice;
// nothing happens until the rep presses Save. The quotation builder is
// pre-filled from it.
//
// The running food + caterer estimate and Save sit in a footer tray at the
// end of the step (same classes as Step 3). Lines shown on first render (the
// legacy banner, the "lead's answer" hint) stay until unmount, so saving never
// shifts the content under the rep's finger. Until a menu is saved, the
// veg / non-veg filter follows the lead's answer, including an edit made in
// Step 2 on this same page.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Building2Icon, Check, ChefHat, Loader2, UtensilsCrossed } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn, formatINR } from "@/lib/utils";
import { VENDOR_PACKAGE_PRICE_UNIT_LABELS } from "@/lib/constants";
import { QUOTE_CATALOG, type QuotePackageOption } from "@/lib/sales/quotation-calc";
import { saveLeadMenuChoice } from "@/actions/lead-plan.actions";
import { planLineQty } from "@/lib/sales/lead-journey";
import { isCateringCategory } from "@/schemas/lead-plan.schema";
import type { JourneyCateringPackage, LeadPlanDTO } from "@/lib/sales/lead-journey.types";
import { StepNotice } from "./lead-step-section";

export interface MenuStepProps {
  leadId: string;
  /** getQuotePackageOptions(lead.preferredVenueId). Only the catering ones are used here. */
  options: QuotePackageOption[];
  plan: LeadPlanDTO | null;
  /** loadLeadJourney().cateringPackage: the saved caterer, looked up live. */
  cateringPackage?: JourneyCateringPackage | null;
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

const NONE = "__none__";
const MAX_NOTES = 2000;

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

/** Suggested package for an unsaved lead: the first (lowest) tier of the matching diet. */
function suggestedPackage(diet: Diet): string | null {
  if (diet === "all") return null;
  return QUOTE_CATALOG.food.find((f) => f.veg === (diet === "veg"))?.id ?? null;
}

interface FormState {
  mode: Mode | null;
  foodPackageId: string | null;
  override: string;
  cateringPackageId: string | null;
  notes: string;
}

function initialState(plan: LeadPlanDTO | null, vegNonVeg: string | null): FormState {
  if (plan?.menuStatus) {
    return {
      mode: plan.menuStatus === "NOT_NEEDED" || plan.foodMode === "HALL_ONLY" ? "HALL_ONLY" : "WITH_FOOD",
      foodPackageId: plan.foodPackageId,
      override: plan.foodPerPlateOverride != null ? String(plan.foodPerPlateOverride) : "",
      cateringPackageId: plan.cateringPackageId,
      notes: plan.menuNotes ?? "",
    };
  }
  const diet = dietFrom(vegNonVeg);
  return { mode: null, foodPackageId: suggestedPackage(diet), override: "", cateringPackageId: null, notes: plan?.menuNotes ?? "" };
}

/** Fingerprint of what Save would send (for the refresh guard and "just saved"). */
function fingerprint(f: FormState): string {
  return JSON.stringify(
    f.mode === "HALL_ONLY"
      ? [f.mode, f.notes.trim()]
      : [f.mode, f.foodPackageId, f.override.trim(), f.cateringPackageId, f.notes.trim()],
  );
}

/** Classes shared with the Step 3 tray (bleeds to the section's px-4 / sm:px-6 edges). */
const TRAY = "-mx-4 -mb-4 border-t bg-muted/30 px-4 py-3 sm:-mx-6 sm:px-6";

function same(a: FormState, b: FormState): boolean {
  if (a.mode !== b.mode || a.notes.trim() !== b.notes.trim()) return false;
  if (a.mode === "HALL_ONLY") return true;
  return a.foodPackageId === b.foodPackageId && a.override.trim() === b.override.trim() && a.cateringPackageId === b.cateringPackageId;
}

export function MenuStep({
  leadId,
  options,
  plan,
  cateringPackage,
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

  const caterers = React.useMemo(() => options.filter((o) => isCateringCategory(o.category)), [options]);
  const catererById = React.useMemo(() => new Map(caterers.map((c) => [c.id, c])), [caterers]);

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

  const savedCatererGone = !!plan?.cateringPackageId && !catererById.has(plan.cateringPackageId);

  // ---- Read-only view ----
  if (!canSave) {
    return (
      <div className="space-y-3">
        {legacyBanner}
        {plan?.menuStatus ? (
          <SavedMenu plan={plan} cateringPackage={cateringPackage ?? null} guestCount={guestCount} />
        ) : (
          !legacyBanner && <StepNotice title="No menu choice saved yet" />
        )}
      </div>
    );
  }

  // ---- Editable view ----
  const saved = initialState(plan, vegNonVeg);
  const overrideNum = form.override.trim() === "" ? null : Number(form.override);
  const overrideInvalid = overrideNum !== null && (!Number.isFinite(overrideNum) || overrideNum <= 0 || overrideNum > 100_000);
  const catererId = form.cateringPackageId && catererById.has(form.cateringPackageId) ? form.cateringPackageId : null;
  const withFoodValid = !!form.foodPackageId || !!catererId;
  const valid =
    form.mode === "HALL_ONLY" ||
    (form.mode === "WITH_FOOD" && withFoodValid && !overrideInvalid && !(overrideNum !== null && !form.foodPackageId));
  const changed = !plan?.menuStatus || !same(form, saved) || (savedCatererGone && form.mode === "WITH_FOOD");
  const dirty = changed && !(justSaved !== null && justSaved === fingerprint(form));
  const canSubmit = !saving && valid && dirty && form.notes.length <= MAX_NOTES;
  const isSaved = !!plan?.menuSavedAt || justSaved !== null;

  const pkg = QUOTE_CATALOG.food.find((f) => f.id === form.foodPackageId) ?? null;
  const rate = overrideNum && !overrideInvalid ? overrideNum : pkg?.perPlate ?? null;
  const guests = guestCount && guestCount > 0 ? guestCount : null;
  const foodList = QUOTE_CATALOG.food.filter((f) => diet === "all" || f.veg === (diet === "veg"));

  // Running estimate (before tax). The caterer line uses the same quantity
  // rule the quotation prefill uses (planLineQty: guests for per-plate, with
  // the package minimum).
  const caterer = catererId ? catererById.get(catererId) ?? null : null;
  const catererPerPlate = caterer?.priceUnit === "PER_PLATE";
  const foodTotal = form.foodPackageId && rate && guests ? rate * guests : null;
  const catererTotal = caterer && (!catererPerPlate || guests) ? caterer.customerPrice * planLineQty(caterer, null, guests) : null;
  const needsGuests = !guests && (!!(form.foodPackageId && rate) || catererPerPlate);
  const grandTotal = needsGuests ? null : (foodTotal ?? 0) + (catererTotal ?? 0);

  function patch(p: Partial<FormState>) {
    setForm((f) => ({ ...f, ...p }));
  }

  async function save() {
    const snapshot = fingerprint(form);
    pendingRef.current = snapshot;
    setSaving(true);
    try {
      const notes = form.notes.trim() || null;
      const res =
        form.mode === "HALL_ONLY"
          ? await saveLeadMenuChoice(leadId, { notNeeded: true, foodMode: "HALL_ONLY", menuNotes: notes })
          : await saveLeadMenuChoice(leadId, {
              notNeeded: false,
              foodMode: "WITH_FOOD",
              foodPackageId: form.foodPackageId,
              foodPerPlateOverride: form.foodPackageId ? overrideNum : null,
              cateringPackageId: catererId,
              menuNotes: notes,
            });
      if (!res.success) {
        pendingRef.current = null;
        toast.error(res.error);
        return;
      }
      setJustSaved(snapshot);
      toast.success(form.mode === "HALL_ONLY" ? "Saved: no food (hall only)." : "Menu choice saved.");
      router.refresh();
    } catch (e) {
      pendingRef.current = null;
      throw e;
    } finally {
      setSaving(false);
    }
  }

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
            hint="Food package and / or a caterer"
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

          {/* ---- Caterer ---- */}
          <div className="space-y-1.5">
            <Label className="text-xs">
              Caterer <span className="text-muted-foreground">(optional vendor package)</span>
            </Label>
            {caterers.length === 0 ? (
              <p className="text-body text-muted-foreground">No catering packages are offered at this venue.</p>
            ) : (
              <Select
                value={catererId ?? NONE}
                onValueChange={(v) => patch({ cateringPackageId: v === NONE ? null : v })}
                disabled={saving}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="No caterer" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No caterer</SelectItem>
                  {caterers.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                      {c.vendorName && c.vendorName !== "—" ? ` · ${c.vendorName}` : ""} · {formatINR(c.customerPrice)}{" "}
                      {VENDOR_PACKAGE_PRICE_UNIT_LABELS[c.priceUnit] ?? ""}
                      {c.inHouseCatering ? " · in-house" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {catererId && catererById.get(catererId)?.inHouseCatering && (
              <Badge variant="outline" className="gap-1 border-amber-200 bg-amber-100 font-medium text-amber-800">
                <ChefHat /> The hall&apos;s in-house caterer
              </Badge>
            )}
            {savedCatererGone && (
              <p className="text-meta text-warning">
                The saved caterer{cateringPackage ? ` (${cateringPackage.name})` : ""} is no longer offered here and will be removed when you save.
              </p>
            )}
          </div>

          {!withFoodValid && <p className="text-meta text-warning">Choose a food package or a caterer, or pick &quot;Without food&quot;.</p>}
        </>
      )}

      {/* ---- Notes ---- */}
      {form.mode && (
        <div className="space-y-1.5">
          <Label htmlFor={`menu-notes-${leadId}`} className="text-xs">
            Menu notes <span className="text-muted-foreground">(optional)</span>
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
              <p className="text-sm font-medium">No food (hall only)</p>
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
                {caterer ? (
                  <p className="numeric break-words text-meta text-muted-foreground">
                    + caterer{" "}
                    {catererTotal != null ? (
                      <span className="font-medium text-foreground">{formatINR(catererTotal)}</span>
                    ) : (
                      <>
                        {formatINR(caterer.customerPrice)} {VENDOR_PACKAGE_PRICE_UNIT_LABELS[caterer.priceUnit] ?? ""}
                      </>
                    )}
                  </p>
                ) : null}
                {grandTotal != null && grandTotal > 0 ? (
                  <p className="break-words text-sm">
                    Total <span className="numeric font-semibold text-foreground">≈ {formatINR(grandTotal)}</span>{" "}
                    <span className="text-meta text-muted-foreground">before tax</span>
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
            Save menu choice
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
}: {
  plan: LeadPlanDTO;
  cateringPackage: JourneyCateringPackage | null;
  guestCount: number | null;
}) {
  if (plan.menuStatus === "NOT_NEEDED" || plan.foodMode === "HALL_ONLY") {
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium">Without food (hall only)</p>
        {plan.menuNotes && <p className="whitespace-pre-wrap break-words text-body text-muted-foreground">{plan.menuNotes}</p>}
      </div>
    );
  }
  const pkg = QUOTE_CATALOG.food.find((f) => f.id === plan.foodPackageId) ?? null;
  const rate = plan.foodPerPlateOverride ?? pkg?.perPlate ?? null;
  const guests = guestCount && guestCount > 0 ? guestCount : null;
  const catererPerPlate = cateringPackage?.priceUnit === "PER_PLATE";
  const foodTotal = rate != null && guests ? rate * guests : null;
  const catererTotal =
    cateringPackage && (!catererPerPlate || guests) ? cateringPackage.customerPrice * planLineQty({ priceUnit: cateringPackage.priceUnit, minPax: null }, null, guests) : null;
  const total = (rate != null && !guests) || (catererPerPlate && !guests) ? null : (foodTotal ?? 0) + (catererTotal ?? 0);
  return (
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="min-w-0">
        <dt className="text-meta uppercase tracking-wide text-muted-foreground">Food package</dt>
        <dd className="break-words text-sm font-medium">
          {plan.foodPackageLabel ?? "None"}
          {rate != null && (
            <span className="numeric font-normal text-muted-foreground">
              {" "}
              · {formatINR(rate)} per plate{plan.foodPerPlateOverride != null ? " (negotiated)" : ""}
              {guestCount && guestCount > 0 ? ` × ${guestCount.toLocaleString("en-IN")}` : ""}
            </span>
          )}
        </dd>
      </div>
      <div className="min-w-0">
        <dt className="text-meta uppercase tracking-wide text-muted-foreground">Caterer</dt>
        <dd className="break-words text-sm font-medium">
          {cateringPackage ? (
            <>
              {cateringPackage.name}
              {cateringPackage.vendorName ? ` · ${cateringPackage.vendorName}` : ""}
              {!cateringPackage.available && <span className="font-normal text-warning"> (no longer offered)</span>}
            </>
          ) : plan.cateringPackageId ? (
            "Saved caterer not found"
          ) : (
            "None"
          )}
        </dd>
      </div>
      {plan.menuNotes && (
        <div className="min-w-0 sm:col-span-2">
          <dt className="text-meta uppercase tracking-wide text-muted-foreground">Notes</dt>
          <dd className="whitespace-pre-wrap break-words text-body text-muted-foreground">{plan.menuNotes}</dd>
        </div>
      )}
      {total != null && total > 0 && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-muted/30 px-3 py-2.5 sm:col-span-2">
          <dt className="text-sm font-medium">
            Estimate <span className="text-meta font-normal text-muted-foreground">food + caterer, before tax</span>
          </dt>
          <dd className="numeric text-sm font-semibold">≈ {formatINR(total)}</dd>
        </div>
      )}
    </dl>
  );
}
