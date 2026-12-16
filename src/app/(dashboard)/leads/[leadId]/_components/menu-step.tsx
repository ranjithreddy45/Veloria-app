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
  /** Lead.vegNonVeg ("Veg Only" | "Non Veg Only" | "Both Veg & Non Veg" | "Jain"). */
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

/** Which food packages to show first, from the lead's veg / non-veg answer. */
function dietFrom(vegNonVeg: string | null | undefined): Diet {
  const v = (vegNonVeg ?? "").toLowerCase();
  if (!v) return "all";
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

  const planKey = `${plan?.menuStatus ?? ""}|${plan?.menuSavedAt ?? ""}`;
  const lastKey = React.useRef(planKey);
  React.useEffect(() => {
    if (lastKey.current === planKey) return;
    lastKey.current = planKey;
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

  const legacyBanner = legacyNote && !plan?.menuStatus ? (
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
  const dirty = !plan?.menuStatus || !same(form, saved) || (savedCatererGone && form.mode === "WITH_FOOD");
  const canSubmit = !saving && valid && dirty && form.notes.length <= MAX_NOTES;

  const pkg = QUOTE_CATALOG.food.find((f) => f.id === form.foodPackageId) ?? null;
  const rate = overrideNum && !overrideInvalid ? overrideNum : pkg?.perPlate ?? null;
  const guests = guestCount && guestCount > 0 ? guestCount : null;
  const foodList = QUOTE_CATALOG.food.filter((f) => diet === "all" || f.veg === (diet === "veg"));

  function patch(p: Partial<FormState>) {
    setForm((f) => ({ ...f, ...p }));
  }

  async function save() {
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
        toast.error(res.error);
        return;
      }
      toast.success(form.mode === "HALL_ONLY" ? "Saved: no food (hall only)." : "Menu choice saved.");
      router.refresh();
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
            {vegNonVeg && !plan?.menuStatus && (
              <p className="text-meta text-muted-foreground">Suggested from the lead&apos;s answer: {vegNonVeg}.</p>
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

          {rate && guests && (
            <p className="text-body text-muted-foreground">
              Food estimate: <span className="numeric font-medium text-foreground">{formatINR(rate)}</span> ×{" "}
              <span className="numeric">{guests.toLocaleString("en-IN")}</span> guests ={" "}
              <span className="numeric font-semibold text-foreground">{formatINR(rate * guests)}</span> before tax. The quotation works out the final figure.
            </p>
          )}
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

      {/* ---- Footer ---- */}
      <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-end">
        {plan?.menuSavedAt && !dirty && (
          <Badge variant="outline" className="border-success/20 bg-success/10 font-medium text-success">
            <Check /> Saved
          </Badge>
        )}
        <Button type="button" onClick={save} disabled={!canSubmit} className="w-full sm:w-auto">
          {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
          Save menu choice
        </Button>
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
    </dl>
  );
}
