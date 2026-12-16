"use client";

// ============================================================
// Step 3 (Vendor Selection): pick the vendor packages the client wants
// (décor, photography, AV …). Catering is NOT here; it belongs to Step 4.
// ------------------------------------------------------------
// Options are the packages offered at the lead's preferred venue
// (getQuotePackageOptions, loaded by the page). Saving writes only the new
// LeadPlan tables through saveLeadVendorChoices; nothing happens until the
// rep presses Save. Per-plate packages follow the guest count at quote time.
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
import { isCateringCategory } from "@/schemas/lead-plan.schema";
import { planLineQty } from "@/lib/sales/lead-journey";
import type { LeadPlanDTO } from "@/lib/sales/lead-journey.types";
import type { QuotePackageOption } from "@/lib/sales/quotation-calc";
import { StepNotice } from "./lead-step-section";

export interface VendorStepProps {
  leadId: string;
  /** getQuotePackageOptions(lead.preferredVenueId). Catering is filtered out here. */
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

function unitLabel(unit: string | null | undefined): string {
  return (unit && VENDOR_PACKAGE_PRICE_UNIT_LABELS[unit]) || (unit ? unit.toLowerCase().replace(/_/g, " ") : "");
}

function categoryLabel(key: string, labels?: Record<string, string>): string {
  return labels?.[key] ?? VENDOR_MODULE_CATEGORY_LABELS[key] ?? key.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function initialSelection(plan: LeadPlanDTO | null): Selected {
  const m: Selected = new Map();
  if (plan?.vendorsStatus === "SELECTED") {
    for (const v of plan.vendors) if (!isCateringCategory(v.category)) m.set(v.vendorPackageId, v.qty);
  }
  return m;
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
  const [selected, setSelected] = React.useState<Selected>(() => initialSelection(plan));
  const [notNeeded, setNotNeeded] = React.useState<boolean>(plan?.vendorsStatus === "NOT_NEEDED");
  const [saving, setSaving] = React.useState(false);

  // Re-sync after a save + router.refresh() brings a new plan down.
  const planKey = `${plan?.vendorsStatus ?? ""}|${plan?.vendorsSavedAt ?? ""}`;
  const lastKey = React.useRef(planKey);
  React.useEffect(() => {
    if (lastKey.current === planKey) return;
    lastKey.current = planKey;
    setSelected(initialSelection(plan));
    setNotNeeded(plan?.vendorsStatus === "NOT_NEEDED");
  }, [planKey, plan]);

  const vendorOptions = React.useMemo(() => options.filter((o) => !isCateringCategory(o.category)), [options]);
  const byId = React.useMemo(() => new Map(vendorOptions.map((o) => [o.id, o])), [vendorOptions]);

  // Saved packages that are no longer offered at this venue (or became catering):
  // they can't be saved again, so they are listed and dropped on the next save.
  const savedVendors = React.useMemo(
    () => (plan?.vendorsStatus === "SELECTED" ? plan.vendors.filter((v) => !isCateringCategory(v.category)) : []),
    [plan],
  );
  const unavailable = savedVendors.filter((v) => !byId.has(v.vendorPackageId));

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? vendorOptions.filter((o) =>
          [o.name, o.vendorName, o.category, categoryLabel(o.category, categoryLabels)].some((s) => s?.toLowerCase().includes(q)),
        )
      : vendorOptions;
    const groups = new Map<string, QuotePackageOption[]>();
    for (const o of list) {
      const g = groups.get(o.category) ?? [];
      g.push(o);
      groups.set(o.category, g);
    }
    return [...groups.entries()].sort((a, b) => categoryLabel(a[0], categoryLabels).localeCompare(categoryLabel(b[0], categoryLabels)));
  }, [query, vendorOptions, categoryLabels]);

  if (!canRead) {
    return (
      <StepNotice title="No access">
        Vendor packages are visible to roles that can read quotations.
      </StepNotice>
    );
  }

  const legacyBanner = legacyNote && !plan?.vendorsStatus ? (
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
  const dirty =
    notNeeded !== (plan?.vendorsStatus === "NOT_NEEDED") ||
    (!notNeeded &&
      (plan?.vendorsStatus !== "SELECTED" ||
        unavailable.length > 0 ||
        lines.length !== savedIds.size ||
        lines.some(([id, qty]) => !savedIds.has(id) || (savedVendors.find((v) => v.vendorPackageId === id)?.qty ?? null) !== qty)));
  const canSubmit = !saving && dirty && (notNeeded || lines.length > 0);

  function toggle(o: QuotePackageOption) {
    setNotNeeded(false);
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(o.id)) next.delete(o.id);
      else next.set(o.id, o.priceUnit === "PER_PLATE" ? null : Math.max(1, o.minPax ?? 1));
      return next;
    });
  }

  function setQty(id: string, qty: number) {
    setSelected((prev) => {
      const next = new Map(prev);
      next.set(id, Number.isFinite(qty) && qty >= 1 ? Math.floor(qty) : 1);
      return next;
    });
  }

  function markNotNeeded(v: boolean) {
    setNotNeeded(v);
    if (v) setSelected(new Map());
  }

  async function save() {
    setSaving(true);
    try {
      const res = await saveLeadVendorChoices(leadId, {
        notNeeded,
        lines: notNeeded
          ? []
          : lines.map(([vendorPackageId, qty]) => {
              const o = byId.get(vendorPackageId)!;
              return { vendorPackageId, qty: o.priceUnit === "PER_PLATE" ? null : planLineQty(o, qty, guestCount) };
            }),
      });
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      toast.success(notNeeded ? "Saved: no vendors needed." : `Saved ${lines.length} vendor package${lines.length === 1 ? "" : "s"}.`);
      router.refresh();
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

      {unavailable.length > 0 && (
        <StepNotice tone="warning" title={`${unavailable.length} saved package${unavailable.length === 1 ? " is" : "s are"} no longer offered here`}>
          {unavailable.map((v) => v.name).join(", ")}. {unavailable.length === 1 ? "It" : "They"} will be removed when you save.
        </StepNotice>
      )}

      {/* ---- Selected ---- */}
      <div className="space-y-2">
        <p className="text-meta font-medium uppercase tracking-wide text-muted-foreground">
          Chosen{lines.length > 0 && <span className="numeric"> · {lines.length}</span>}
        </p>
        {notNeeded ? (
          <p className="text-body text-muted-foreground">No vendors needed. Untick below to choose packages.</p>
        ) : lines.length === 0 ? (
          <p className="text-body text-muted-foreground">Nothing chosen yet. Add packages from the list below.</p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {lines.map(([id, qty]) => {
              const o = byId.get(id)!;
              const perPlate = o.priceUnit === "PER_PLATE";
              const effective = planLineQty(o, qty, guestCount);
              return (
                <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="break-words text-sm font-medium">{o.name}</p>
                    <p className="break-words text-meta text-muted-foreground">
                      {categoryLabel(o.category, categoryLabels)}
                      {o.vendorName && o.vendorName !== "—" ? ` · ${o.vendorName}` : ""} ·{" "}
                      <span className="numeric">{formatINR(o.customerPrice)}</span> {unitLabel(o.priceUnit)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {perPlate ? (
                      <span className="numeric text-meta text-muted-foreground">
                        × {effective.toLocaleString("en-IN")} guests{o.minPax && effective === o.minPax && (guestCount ?? 0) < o.minPax ? " (minimum)" : ""}
                      </span>
                    ) : (
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="size-8"
                          aria-label={`Fewer ${o.name}`}
                          disabled={saving || effective <= Math.max(1, o.minPax ?? 1)}
                          onClick={() => setQty(id, effective - 1)}
                        >
                          <Minus className="size-3.5" />
                        </Button>
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={Math.max(1, o.minPax ?? 1)}
                          value={qty ?? effective}
                          onChange={(e) => setQty(id, Number(e.target.value))}
                          className="numeric h-8 w-16 text-center"
                          aria-label={`Quantity of ${o.name}`}
                          disabled={saving}
                        />
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="size-8"
                          aria-label={`More ${o.name}`}
                          disabled={saving}
                          onClick={() => setQty(id, effective + 1)}
                        >
                          <Plus className="size-3.5" />
                        </Button>
                        {o.minPax && (qty ?? 0) < o.minPax && (
                          <span className="numeric text-meta text-warning">min {o.minPax}</span>
                        )}
                      </div>
                    )}
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-8 text-muted-foreground"
                      aria-label={`Remove ${o.name}`}
                      disabled={saving}
                      onClick={() => toggle(o)}
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* ---- Catalogue ---- */}
      {!notNeeded && (
        <div className="space-y-2">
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
            <p className="py-4 text-center text-body text-muted-foreground">No packages match &quot;{query.trim()}&quot;.</p>
          ) : (
            <div className="max-h-[28rem] space-y-4 overflow-y-auto rounded-xl border p-2 sm:p-3">
              {filtered.map(([cat, opts]) => (
                <section key={cat} className="space-y-1">
                  <h4 className="sticky top-0 z-10 bg-card/95 px-1 py-1 text-meta font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur">
                    {categoryLabel(cat, categoryLabels)} <span className="numeric font-normal">({opts.length})</span>
                  </h4>
                  <ul className="space-y-1">
                    {opts.map((o) => {
                      const on = selected.has(o.id);
                      return (
                        <li key={o.id}>
                          <button
                            type="button"
                            onClick={() => toggle(o)}
                            disabled={saving}
                            aria-pressed={on}
                            className={cn(
                              "flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                              on ? "border-primary/30 bg-primary/5" : "border-transparent hover:bg-muted/50",
                            )}
                          >
                            <span
                              className={cn(
                                "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border",
                                on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card",
                              )}
                              aria-hidden
                            >
                              {on && <Check className="size-3.5" strokeWidth={3} />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block break-words text-sm font-medium">{o.name}</span>
                              <span className="block break-words text-meta text-muted-foreground">
                                {o.vendorName && o.vendorName !== "—" ? o.vendorName : "Vendor"}
                                {o.minPax ? ` · min ${o.minPax.toLocaleString("en-IN")}` : ""}
                              </span>
                            </span>
                            <span className="shrink-0 text-right">
                              <span className="numeric block text-sm font-semibold">{formatINR(o.customerPrice)}</span>
                              <span className="block text-meta text-muted-foreground">{unitLabel(o.priceUnit)}</span>
                            </span>
                          </button>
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

      {/* ---- Footer ---- */}
      <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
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
        <div className="flex flex-wrap items-center gap-2">
          {plan?.vendorsSavedAt && !dirty && (
            <Badge variant="outline" className="border-success/20 bg-success/10 font-medium text-success">
              <Check /> Saved
            </Badge>
          )}
          <Button type="button" onClick={save} disabled={!canSubmit} className="w-full sm:w-auto">
            {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
            Save vendor choices
          </Button>
        </div>
      </div>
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
  return (
    <ul className="divide-y rounded-xl border">
      {vendors.map((v) => {
        const qty = planLineQty({ priceUnit: v.priceUnit, minPax: v.minPax }, v.qty, guestCount);
        return (
          <li key={v.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-3 py-3">
            <div className="min-w-0 flex-1 basis-48">
              <p className="break-words text-sm font-medium">{v.name}</p>
              <p className="break-words text-meta text-muted-foreground">
                {categoryLabel(v.category, categoryLabels)}
                {v.vendorName ? ` · ${v.vendorName}` : ""}
              </p>
            </div>
            <p className="numeric shrink-0 text-meta text-muted-foreground">
              {formatINR(v.unitPrice)} {unitLabel(v.priceUnit)} × {qty.toLocaleString("en-IN")}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
