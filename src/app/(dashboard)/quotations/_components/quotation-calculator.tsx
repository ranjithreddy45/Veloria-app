"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Calculator, Loader2, Lock, PencilLine, Plus, Save, Send, Trash2, X } from "lucide-react";
import { getDateDemand, type DateDemandResult } from "@/actions/date-demand.actions";
import { DateDemandBanner } from "./date-demand-banner";

import {
  computeQuotation,
  computePackageLine,
  QUOTE_CATALOG,
  DEFAULT_ROOM_CHARGE,
  type QuotationInput,
  type PackageLine,
  type PackageDiscountType,
  type QuotePackageOption,
  type CustomLine,
  customLineAmount,
  MAX_CUSTOM_LINES,
  MAX_CUSTOM_LINE_LABEL,
} from "@/lib/sales/quotation-calc";
import {
  createSalesQuotation,
  updateSalesQuotation,
  submitSalesQuotation,
} from "@/actions/sales-quotation.actions";
import type { QuotationMeta } from "@/lib/sales/quote-pricing";
import { getQuotePackageOptions } from "@/actions/quote-packages.actions";
import { reviseSalesQuotation } from "@/actions/quote-revision.actions";
import { MIN_REVISION_REASON_LENGTH } from "@/lib/sales/quote-revision";
import {
  CUSTOM_VENUE_GST_OPTIONS,
  CUSTOM_VENUE_MAX_LENGTH,
  validCustomVenueTaxRate,
} from "@/lib/sales/custom-venue";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { isCateringCategory } from "@/schemas/lead-plan.schema";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const NONE = "__none__";
/** Hall / Venue option: an outside venue typed by hand. */
const CUSTOM_VENUE = "__custom_venue__";

let _rowSeq = 0;
function rowId(): string {
  _rowSeq += 1;
  return `pl_${Date.now().toString(36)}_${_rowSeq}`;
}

interface LeadOpt {
  id: string;
  title: string;
  contactId?: string | null;
  clientName?: string | null;
  clientPhone?: string | null;
  clientEmail?: string | null;
  /** The enquiry's address, formatted (lib/sales/client-address.ts). */
  clientAddress?: string | null;
}
interface VenueOpt {
  id: string;
  name: string;
  inHouseCateringRequired?: boolean;
  inHouseCateringNote?: string | null;
  /** GST rates this property charges. Empty = the planner's 5% fallback. */
  taxSlabs?: {
    id: string;
    name: string;
    cgstRate: unknown;
    sgstRate: unknown;
    igstRate: unknown;
    isDefault: boolean;
  }[];
}

/** GST on hall rent charged on its own (no food), in percent. */
const HALL_RENT_GST_PCT = 18;

/** Combined percentage of a slab row, whatever shape the Decimal arrived in. */
function slabTotal(s: { cgstRate: unknown; sgstRate: unknown; igstRate: unknown }): number {
  return Number(s.cgstRate) + Number(s.sgstRate) + Number(s.igstRate);
}

/** 0.18 → "18%", 0.05 → "5%" — no trailing zeros. */
function pct(rate: number): string {
  return `${Number((rate * 100).toFixed(2))}%`;
}

export interface QuotationInitial {
  id: string;
  input: QuotationInput;
  meta: QuotationMeta;
}

/**
 * Edit-in-place mode for an APPROVED / SENT / BOOKED quote (quotes:revise).
 * The same editor, but saving writes a revision with a required reason
 * instead of a draft, and a booked quote's date / hall / slot are locked.
 */
export interface QuotationReviseMode {
  /** The quote has a booked slot: event date, hall and time slot are locked. */
  hasBooking: boolean;
  /** The quote has an invoice that the edit will update. */
  hasInvoice: boolean;
  onCancel: () => void;
}

interface Props {
  leads: LeadOpt[];
  venues: VenueOpt[];
  initial?: QuotationInitial;
  revise?: QuotationReviseMode;
  /** Venue-scoped CRMs can't raise outside-venue quotes (the server refuses too). */
  canUseOutsideVenue?: boolean;
  /**
   * The lead already has a quotation and a Sales Head is starting one for a
   * separate event: ask why (the server needs the reason).
   */
  separateEventFor?: string | null;
}

export function QuotationCalculator({
  leads,
  venues,
  initial,
  revise,
  canUseOutsideVenue = true,
  separateEventFor = null,
}: Props) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState("");
  const [separateReason, setSeparateReason] = useState("");
  const isRevise = !!revise && !!initial?.id;
  // A booked quote's date, hall and slot belong to the booking.
  const placementLocked = isRevise && !!revise?.hasBooking;

  // ---- Customer / context ----
  const [leadId, setLeadId] = useState(initial?.meta.leadId ?? "");
  const [venueId, setVenueId] = useState(initial?.meta.venueId ?? "");
  // An outside venue (not one of ours): a typed name and a GST rate the rep picks.
  const startsOutside = !initial?.meta.venueId && !!initial?.meta.customVenueName;
  const [outsideVenue, setOutsideVenue] = useState(startsOutside);
  const [customVenueName, setCustomVenueName] = useState(initial?.meta.customVenueName ?? "");
  const [customTaxRate, setCustomTaxRate] = useState<string>(() => {
    const r = startsOutside ? validCustomVenueTaxRate(initial?.input.taxRate) : null;
    return r != null ? String(r) : "";
  });
  // Which of the property's GST rates this quote uses. Empty = let the property
  // decide, which is exactly what happens when it has one rate or a default.
  const [taxSlabId, setTaxSlabId] = useState(initial?.meta.taxSlabId ?? "");
  // True once the rep picks a GST rate in this session. Until then, switching
  // With food / Without food drops the rate so the new mode's default applies
  // (a saved hall-only 18% must not follow the quote into a with-food 5%).
  const [rateTouched, setRateTouched] = useState(false);
  const [clientName, setClientName] = useState(initial?.meta.clientName ?? "");
  const [clientPhone, setClientPhone] = useState(initial?.meta.clientPhone ?? "");
  const [clientEmail, setClientEmail] = useState(initial?.meta.clientEmail ?? "");
  const [clientAddress, setClientAddress] = useState(initial?.meta.clientAddress ?? "");
  const [occasion, setOccasion] = useState(initial?.meta.occasion ?? "");
  const [eventDate, setEventDate] = useState(
    initial?.meta.eventDate ? String(initial.meta.eventDate).slice(0, 10) : ""
  );
  const [timeSlot, setTimeSlot] = useState(initial?.meta.timeSlot ?? "");
  const [notes, setNotes] = useState(initial?.meta.notes ?? "");

  // ---- Line item inputs ----
  const [guestCount, setGuestCount] = useState<string>(
    initial?.input.guestCount ? String(initial.input.guestCount) : ""
  );
  const [foodMode, setFoodMode] = useState<"WITH_FOOD" | "HALL_ONLY">(
    initial?.input.foodMode ?? "WITH_FOOD"
  );
  const [foodPackageId, setFoodPackageId] = useState(initial?.input.foodPackageId ?? "");
  const [foodOverride, setFoodOverride] = useState<string>(
    initial?.input.foodPerPlateOverride != null ? String(initial.input.foodPerPlateOverride) : ""
  );
  const [hallRate, setHallRate] = useState<string>(
    initial?.input.hallRate ? String(initial.input.hallRate) : ""
  );
  const [hallHours, setHallHours] = useState<string>(
    initial?.input.hallHours ? String(initial.input.hallHours) : "4"
  );
  const [decorId, setDecorId] = useState(initial?.input.decorId ?? "");
  const [activityIds, setActivityIds] = useState<string[]>(initial?.input.activityIds ?? []);
  const [cakeId, setCakeId] = useState(initial?.input.cakeId ?? "");
  const [cakeKg, setCakeKg] = useState<string>(
    initial?.input.cakeKg ? String(initial.input.cakeKg) : ""
  );
  const [photographyId, setPhotographyId] = useState(initial?.input.photographyId ?? "");
  const [photoCustom, setPhotoCustom] = useState<string>(
    initial?.input.photographyCustomAmount != null ? String(initial.input.photographyCustomAmount) : ""
  );
  const [drinksPerPerson, setDrinksPerPerson] = useState<string>(
    initial?.input.drinksPerPerson ? String(initial.input.drinksPerPerson) : ""
  );
  const [rooms, setRooms] = useState<string>(
    initial?.input.rooms ? String(initial.input.rooms) : ""
  );
  const [roomCharge, setRoomCharge] = useState<string>(
    initial?.input.roomCharge ? String(initial.input.roomCharge) : String(DEFAULT_ROOM_CHARGE)
  );
  const [discountPct, setDiscountPct] = useState<string>(
    initial?.input.discountPct ? String(initial.input.discountPct) : ""
  );

  // ---- Vendor-package line items (repeatable, multiple-per-category) ----
  const [pkgOptions, setPkgOptions] = useState<QuotePackageOption[]>([]);
  const [pkgLoaded, setPkgLoaded] = useState(false);
  const [packageLines, setPackageLines] = useState<PackageLine[]>(
    (initial?.input.packageLines ?? []).map((p) => ({ ...p, id: p.id ?? rowId() }))
  );
  // Re-fetch package options whenever the selected hall changes so only the
  // vendors/menus available at that hall are offered (items 1–2).
  useEffect(() => {
    let active = true;
    setPkgLoaded(false);
    getQuotePackageOptions(venueId || null)
      .then((opts) => { if (active) setPkgOptions(opts); })
      .catch(() => { if (active) setPkgOptions([]); })
      .finally(() => { if (active) setPkgLoaded(true); });
    return () => { active = false; };
  }, [venueId]);

  // Packages grouped by category for the grouped Select.
  const pkgByCategory = useMemo(() => {
    const map = new Map<string, QuotePackageOption[]>();
    for (const o of pkgOptions) {
      const arr = map.get(o.category) ?? [];
      arr.push(o);
      map.set(o.category, arr);
    }
    return Array.from(map.entries());
  }, [pkgOptions]);
  const optById = useMemo(() => new Map(pkgOptions.map((o) => [o.id, o])), [pkgOptions]);

  // Custom items: anything not in the catalogue, priced by Sales (unit × qty).
  // Older stored lines with only an amount open as 1 × that amount.
  const [customLines, setCustomLines] = useState<CustomLine[]>(() =>
    (initial?.input.customLines ?? []).map((c) => ({
      id: c.id ?? rowId(),
      label: c.label ?? "",
      unitPrice: c.unitPrice ?? (c.qty == null ? c.amount : 0),
      qty: c.qty ?? 1,
      amount: c.amount ?? 0,
    }))
  );
  function addCustomLine() {
    setCustomLines((prev) =>
      prev.length >= MAX_CUSTOM_LINES ? prev : [...prev, { id: rowId(), label: "", unitPrice: 0, qty: 1, amount: 0 }]
    );
  }
  function patchCustomLine(id: string, patch: Partial<CustomLine>) {
    setCustomLines((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }
  function removeCustomLine(id: string) {
    setCustomLines((prev) => prev.filter((c) => c.id !== id));
  }

  function addPackageLine() {
    setPackageLines((prev) => [
      ...prev,
      { id: rowId(), vendorPackageId: "", name: "", category: "", unitPrice: 0, qty: 1 },
    ]);
  }
  function removePackageLine(id: string) {
    setPackageLines((prev) => prev.filter((p) => p.id !== id));
  }
  function patchPackageLine(id: string, patch: Partial<PackageLine>) {
    setPackageLines((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }
  function pickPackage(id: string, vendorPackageId: string) {
    const opt = optById.get(vendorPackageId);
    if (!opt) return;
    // Pax-aware default qty: per-plate (per-person) packages default to the
    // current guest count when it's set; everything else uses the min-pax floor.
    const pax = num(guestCount);
    const defaultQty =
      opt.priceUnit === "PER_PLATE" && pax >= 1
        ? pax
        : opt.minPax && opt.minPax > 0
        ? opt.minPax
        : 1;
    patchPackageLine(id, {
      vendorPackageId: opt.id,
      name: opt.name,
      category: opt.category,
      // Catalog reference price + editable revised cost defaulted to catalog.
      unitPrice: opt.customerPrice,
      revisedUnitPrice: opt.customerPrice,
      minPax: opt.minPax ?? undefined,
      qty: defaultQty,
      // Reset any prior discount — caps are per-package.
      discountType: undefined,
      discountValue: undefined,
    });
  }
  // Rupee cap on the discount for a line, per the package's maxDiscount* config.
  function maxDiscountRupees(opt: QuotePackageOption | undefined, gross: number): number {
    if (!opt || opt.maxDiscountValue == null || !opt.maxDiscountType) return 0;
    return opt.maxDiscountType === "PERCENT"
      ? gross * (Math.min(100, opt.maxDiscountValue) / 100)
      : opt.maxDiscountValue;
  }

  const num = (s: string) => {
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : 0;
  };

  const input: QuotationInput = useMemo(
    () => ({
      guestCount: num(guestCount),
      foodMode,
      // Hall-only: per-hour charge replaces food. With-food: per-plate food.
      hallRate: foodMode === "HALL_ONLY" && hallRate ? num(hallRate) : undefined,
      hallHours: foodMode === "HALL_ONLY" ? num(hallHours) || 4 : undefined,
      foodPackageId: foodMode === "HALL_ONLY" ? undefined : foodPackageId || undefined,
      foodPerPlateOverride: foodOverride ? num(foodOverride) : null,
      decorId: decorId || undefined,
      activityIds,
      cakeId: cakeId || undefined,
      cakeKg: cakeKg ? num(cakeKg) : undefined,
      photographyId: photographyId || undefined,
      photographyCustomAmount: photoCustom ? num(photoCustom) : undefined,
      drinksPerPerson: drinksPerPerson ? num(drinksPerPerson) : undefined,
      rooms: rooms ? num(rooms) : undefined,
      roomCharge: roomCharge ? num(roomCharge) : undefined,
      // Only completed package lines (a picked package) reach the engine/persist.
      // A line whose package is inactive/deleted (not in the loaded options) is
      // treated as unavailable and excluded from the total until re-selected.
      packageLines: packageLines
        .filter((p) => p.vendorPackageId && (!pkgLoaded || optById.has(p.vendorPackageId)))
        .map((p) => ({
          id: p.id,
          vendorPackageId: p.vendorPackageId,
          name: p.name,
          category: p.category,
          unitPrice: p.unitPrice,
          revisedUnitPrice: p.revisedUnitPrice,
          qty: Math.max(0, Math.floor(p.qty || 0)),
          minPax: p.minPax,
          discountType: p.discountType,
          discountValue: p.discountValue,
        })),
      // Custom items with a name reach the engine; it prices them unit × qty.
      customLines: customLines
        .filter((c) => c.label.trim())
        .map((c) => {
          const unitPrice = Number.isFinite(c.unitPrice) ? (c.unitPrice as number) : 0;
          const qty = Math.max(0, Math.floor(c.qty || 0));
          return { id: c.id, label: c.label.trim(), unitPrice, qty, amount: customLineAmount({ amount: 0, unitPrice, qty }) };
        }),
      discountPct: discountPct ? num(discountPct) : undefined,
    }),
    [
      guestCount, foodMode, hallRate, hallHours, foodPackageId, foodOverride, decorId, activityIds, cakeId, cakeKg,
      photographyId, photoCustom, drinksPerPerson, rooms, roomCharge, packageLines, customLines, discountPct, pkgLoaded, optById,
    ]
  );

  const selectedVenue = venues.find((v) => v.id === venueId) ?? null;

  // The rate that will actually be charged, worked out the same way the server
  // does it: an explicit pick wins, then the property's default, then its only
  // rate. Several rates and no pick means the quote cannot go for approval, so
  // the picker says so rather than quietly using one.
  const venueRates = selectedVenue?.taxSlabs ?? [];
  // Hall rent on its own is 18% GST (property-type.ts): a hall-only quote
  // starts on the property's 18% rate rather than its default (often 5%).
  // An explicit pick still wins.
  // Editing an approved quote keeps the GST rate it was approved with until
  // someone changes the hall or picks a rate — the server applies the same rule.
  const frozenTaxRate = initial?.input.taxRate;
  const keepFrozenTax =
    isRevise &&
    frozenTaxRate != null &&
    venueId === (initial?.meta.venueId ?? "") &&
    taxSlabId === (initial?.meta.taxSlabId ?? "");
  const hallOnlyRate =
    foodMode === "HALL_ONLY" && !keepFrozenTax ? venueRates.find((r) => Math.abs(slabTotal(r) - HALL_RENT_GST_PCT) < 0.001) ?? null : null;
  const chosenRate =
    venueRates.find((r) => r.id === taxSlabId) ??
    hallOnlyRate ??
    (venueRates.length === 1 ? venueRates[0] : venueRates.find((r) => r.isDefault) ?? null);
  const switchFoodMode = (m: "WITH_FOOD" | "HALL_ONLY") => {
    if (m === foodMode) return;
    if (!rateTouched && !keepFrozenTax && !outsideVenue) setTaxSlabId("");
    setFoodMode(m);
  };
  // Hall-only with catering lines: the chosen rate applies to the food too.
  const hallOnlyWithCatering =
    foodMode === "HALL_ONLY" && packageLines.some((l) => isCateringCategory(l.category));
  const outsideRate = outsideVenue ? validCustomVenueTaxRate(customTaxRate) : null;
  const mustPickOutsideRate = outsideVenue && outsideRate == null;
  const mustPickRate = !outsideVenue && !keepFrozenTax && venueRates.length > 1 && !chosenRate;
  // A hall with no GST rates set up falls back to the planner's 5%.
  const hallOnlyNoRate =
    foodMode === "HALL_ONLY" && !outsideVenue && !!venueId && !keepFrozenTax && venueRates.length === 0;
  // Hall-only below 18%: allowed (someone may have a reason) but flagged.
  const hallOnlyLowGst =
    foodMode === "HALL_ONLY" &&
    !keepFrozenTax &&
    (outsideVenue
      ? outsideRate != null && outsideRate * 100 < HALL_RENT_GST_PCT - 0.001
      : chosenRate != null && slabTotal(chosenRate) < HALL_RENT_GST_PCT - 0.001);
  const effectiveTaxRate = outsideVenue
    ? outsideRate ?? undefined
    : keepFrozenTax
      ? frozenTaxRate
      : chosenRate
        ? slabTotal(chosenRate) / 100
        : undefined;

  const result = useMemo(
    () => computeQuotation(effectiveTaxRate != null ? { ...input, taxRate: effectiveTaxRate } : input),
    [input, effectiveTaxRate]
  );

  // Demand-based pricing guidance for the chosen date (Muhurtham / weekend / scarcity).
  const [demand, setDemand] = useState<DateDemandResult | null>(null);
  useEffect(() => {
    if (!eventDate) { setDemand(null); return; }
    let active = true;
    getDateDemand(eventDate, venueId || null, timeSlot || null)
      .then((r) => { if (active) setDemand(r.success ? r.data : null); })
      .catch(() => { if (active) setDemand(null); });
    return () => { active = false; };
  }, [eventDate, venueId, timeSlot]);

  const meta: QuotationMeta = {
    clientName, clientPhone, clientEmail, clientAddress, occasion,
    eventDate: eventDate || null, timeSlot, notes,
    leadId: leadId || null,
    venueId: outsideVenue ? null : venueId || null,
    // Explicit null when it is one of our halls, so the server clears the name.
    customVenueName: outsideVenue ? customVenueName.trim() || null : null,
    customTaxRate: outsideVenue ? outsideRate : null,
    taxSlabId: outsideVenue
      ? null
      : keepFrozenTax
        ? initial?.meta.taxSlabId ?? null
        : chosenRate?.id ?? null,
    contactId: leads.find((l) => l.id === leadId)?.contactId ?? null,
  };

  function onPickLead(id: string) {
    const v = id === NONE ? "" : id;
    setLeadId(v);
    const lead = leads.find((l) => l.id === v);
    if (lead) {
      if (lead.clientName && !clientName) setClientName(lead.clientName);
      if (lead.clientPhone && !clientPhone) setClientPhone(lead.clientPhone);
      if (lead.clientEmail && !clientEmail) setClientEmail(lead.clientEmail);
      if (lead.clientAddress && !clientAddress) setClientAddress(lead.clientAddress);
    }
  }

  /** The outside-venue fields are complete enough to save (and, if asked, to submit). */
  function outsideVenueReady(submitting: boolean): boolean {
    // A priced custom item without a name would otherwise be dropped on save.
    const unnamed = customLines.find((c) => !c.label.trim() && ((c.unitPrice ?? 0) > 0 || (c.qty ?? 1) > 1));
    if (unnamed) {
      toast.error("Give every custom item a name, or remove the empty one.");
      return false;
    }
    if (!outsideVenue) return true;
    if (!customVenueName.trim()) {
      toast.error("Type the outside venue's name, or pick one of our halls.");
      return false;
    }
    if (submitting && outsideRate == null) {
      toast.error("Choose the GST rate for the outside venue.");
      return false;
    }
    return true;
  }

  async function saveRevision() {
    if (!initial?.id) return;
    if (!outsideVenueReady(true)) return;
    const why = reason.trim();
    if (why.length < MIN_REVISION_REASON_LENGTH) {
      toast.error("Write a short reason for the change before saving.");
      return;
    }
    setSaving(true);
    try {
      const res = await reviseSalesQuotation(initial.id, input, why, meta);
      if (!res.success) {
        toast.error(res.error);
        return;
      }
      const d = res.data;
      if (d.invoiceSyncStatus === "FAILED") {
        toast.warning(`Quote saved (revision ${d.revisionNo}), but the invoice wasn't updated: ${d.invoiceSyncNote}`);
      } else {
        toast.success(
          d.invoiceSyncStatus === "SYNCED"
            ? `Quote updated (revision ${d.revisionNo}). ${d.invoiceSyncNote}`
            : `Quote updated (revision ${d.revisionNo}).`
        );
      }
      revise?.onCancel();
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  function toggleActivity(id: string) {
    setActivityIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function save(submit: boolean) {
    if (!outsideVenueReady(submit)) return;
    setSaving(true);
    try {
      let id = initial?.id;
      if (id) {
        const res = await updateSalesQuotation(id, input, meta);
        if (!res.success) return toast.error(res.error);
      } else {
        const res = await createSalesQuotation(
          input,
          meta,
          separateEventFor ? { separateEventReason: separateReason } : {}
        );
        if (!res.success) return toast.error(res.error);
        id = res.data.id;
      }
      if (submit && id) {
        const sub = await submitSalesQuotation(id);
        if (!sub.success) {
          toast.error(sub.error);
          router.push(`/quotations/${id}`);
          return;
        }
        toast.success("Quotation submitted for approval.");
      } else {
        toast.success("Quotation saved.");
      }
      router.push(`/quotations/${id}`);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  const field = "space-y-1.5";

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      {/* ---- Form ---- */}
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Customer &amp; event</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {separateEventFor && !initial?.id && (
              <div className={`${field} sm:col-span-2 rounded-lg border border-warning/30 bg-warning/5 p-3`}>
                <Label htmlFor="separate-event-reason">
                  Why is this a separate event? <span className="text-destructive">*</span>
                </Label>
                <p className="text-meta text-muted-foreground">
                  This lead already has quotation {separateEventFor}. A second one is only for a different
                  event (e.g. engagement and wedding). To change the existing quote, edit that one instead.
                </p>
                <Input
                  id="separate-event-reason"
                  value={separateReason}
                  onChange={(e) => setSeparateReason(e.target.value)}
                  maxLength={300}
                  placeholder="e.g. Engagement on 12 Jan; the existing quote is the wedding on 3 Feb"
                />
              </div>
            )}
            <div className={field}>
              <Label>Link to lead (optional)</Label>
              <Select value={leadId || NONE} onValueChange={onPickLead} disabled={isRevise}>
                <SelectTrigger className="w-full min-w-0 [&>span]:truncate"><SelectValue placeholder="No lead" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No lead</SelectItem>
                  {leads.map((l) => (
                    <SelectItem key={l.id} value={l.id}>{l.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className={field}>
              <Label>Hall / venue{placementLocked && <Lock className="ml-1 inline size-3 text-muted-foreground" />}</Label>
              <Select
                value={outsideVenue ? CUSTOM_VENUE : venueId || NONE}
                onValueChange={(v) => {
                  if (v === CUSTOM_VENUE) {
                    setOutsideVenue(true);
                    setVenueId("");
                    return;
                  }
                  setOutsideVenue(false);
                  setVenueId(v === NONE ? "" : v);
                }}
                disabled={placementLocked}
              >
                <SelectTrigger className="w-full min-w-0 [&>span]:truncate"><SelectValue placeholder="Select venue" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>—</SelectItem>
                  {venues.map((v) => (
                    <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>
                  ))}
                  {(canUseOutsideVenue || outsideVenue) && (
                    <SelectItem value={CUSTOM_VENUE}>Other venue (type the name)…</SelectItem>
                  )}
                </SelectContent>
              </Select>
              {outsideVenue && (
                <>
                  <Input
                    value={customVenueName}
                    onChange={(e) => setCustomVenueName(e.target.value)}
                    maxLength={CUSTOM_VENUE_MAX_LENGTH}
                    placeholder="Venue name, e.g. Taj West End, Race Course Road"
                    aria-label="Outside venue name"
                    disabled={placementLocked}
                    autoFocus={!startsOutside}
                  />
                  <p className="text-meta text-muted-foreground">
                    Not one of our halls. It shows on the quote and PDF; there is no slot of ours to block.
                  </p>
                </>
              )}
              {selectedVenue?.inHouseCateringRequired && (
                <p className="rounded-md bg-amber-50 px-2.5 py-1.5 text-meta text-amber-800 ring-1 ring-amber-200/80 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-800/50">
                  In-house catering required at this hall.{" "}
                  {selectedVenue.inHouseCateringNote?.trim() ||
                    "Food must be purchased from the hall's own caterer."}
                </p>
              )}
            </div>
            {/* GST — only for a property that has rates configured. One rate
                applies itself; several have to be chosen, because a quote sent
                at the wrong rate is a number the customer has already agreed
                to. Properties with none keep the planner's 5%. */}
            {outsideVenue && (
              <div className={field}>
                <Label>
                  GST rate
                  {mustPickOutsideRate && <span className="text-destructive"> *</span>}
                </Label>
                <Select value={outsideRate != null ? String(outsideRate) : NONE} onValueChange={(v) => setCustomTaxRate(v === NONE ? "" : v)}>
                  <SelectTrigger className="w-full min-w-0 [&>span]:truncate">
                    <SelectValue placeholder="Choose the GST rate" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>—</SelectItem>
                    {CUSTOM_VENUE_GST_OPTIONS.map((o) => (
                      <SelectItem key={o.rate} value={String(o.rate)}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p
                  className={
                    mustPickOutsideRate
                      ? "text-destructive text-meta"
                      : hallOnlyLowGst
                        ? "text-warning text-meta"
                        : "text-muted-foreground text-meta"
                  }
                >
                  {mustPickOutsideRate
                    ? "Choose the rate before sending for approval. Hall rent and 4-/5-star hotels are 18%."
                    : hallOnlyLowGst
                      ? `Hall only (no food) is normally ${HALL_RENT_GST_PCT}% GST. Check this rate before sending.`
                      : "Chosen for this outside venue. Hall rent and 4-/5-star hotels are 18%."}
                </p>
              </div>
            )}
            {!outsideVenue && venueRates.length > 0 && (
              <div className={field}>
                <Label>
                  GST rate
                  {mustPickRate && <span className="text-destructive"> *</span>}
                </Label>
                <Select
                  value={chosenRate?.id ?? NONE}
                  onValueChange={(v) => {
                    setRateTouched(true);
                    setTaxSlabId(v === NONE ? "" : v);
                  }}
                >
                  <SelectTrigger className="w-full min-w-0 [&>span]:truncate">
                    <SelectValue placeholder="Choose the GST rate" />
                  </SelectTrigger>
                  <SelectContent>
                    {venueRates.length > 1 && <SelectItem value={NONE}>—</SelectItem>}
                    {venueRates.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.name} — {slabTotal(r)}%
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p
                  className={
                    mustPickRate
                      ? "text-destructive text-meta"
                      : hallOnlyLowGst
                        ? "text-warning text-meta"
                        : "text-muted-foreground text-meta"
                  }
                >
                  {mustPickRate
                    ? "This property charges more than one rate. Pick one before sending for approval."
                    : hallOnlyLowGst
                      ? `Hall only (no food) is normally ${HALL_RENT_GST_PCT}% GST. Check this rate before sending.`
                    : keepFrozenTax && frozenTaxRate != null
                      ? `Kept at ${pct(frozenTaxRate)}, the rate this quote was approved with. Pick a rate to change it.`
                      : "From the property type. Change it here if this event is charged differently."}
                </p>
              </div>
            )}
            <div className={field}>
              <Label>Client name</Label>
              <Input value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="Mr/Mrs. ..." />
            </div>
            <div className={field}>
              <Label>Phone</Label>
              <Input value={clientPhone} onChange={(e) => setClientPhone(e.target.value)} placeholder="Phone number" />
            </div>
            <div className={field}>
              <Label>Email</Label>
              <Input value={clientEmail} onChange={(e) => setClientEmail(e.target.value)} placeholder="Email (for sending)" />
            </div>
            <div className={`${field} sm:col-span-2`}>
              <Label>Client address</Label>
              <Textarea
                value={clientAddress}
                onChange={(e) => setClientAddress(e.target.value)}
                rows={2}
                placeholder="From the enquiry — add or correct it here; it prints in the quotation header"
              />
            </div>
            <div className={field}>
              <Label>Occasion</Label>
              <Input value={occasion} onChange={(e) => setOccasion(e.target.value)} placeholder="Baby shower, Birthday..." />
            </div>
            <div className={field}>
              <Label>Event date{placementLocked && <Lock className="ml-1 inline size-3 text-muted-foreground" />}</Label>
              <Input type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} disabled={placementLocked} />
            </div>
            <div className={field}>
              <Label>Time slot{placementLocked && <Lock className="ml-1 inline size-3 text-muted-foreground" />}</Label>
              <Select value={timeSlot || NONE} onValueChange={(v) => setTimeSlot(v === NONE ? "" : v)} disabled={placementLocked}>
                <SelectTrigger className="w-full min-w-0 [&>span]:truncate"><SelectValue placeholder="Select slot" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>—</SelectItem>
                  {QUOTE_CATALOG.timeSlots.map((s) => (
                    <SelectItem key={s} value={s}>{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className={field}>
              <Label>Guest Count *</Label>
              <Input type="number" min={1} value={guestCount} onChange={(e) => setGuestCount(e.target.value)} placeholder="e.g. 120" />
            </div>
            {placementLocked && (
              <p className="sm:col-span-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-meta text-muted-foreground">
                The slot is booked, so the hall, event date and time slot are locked. To change them, move the booking first.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Line items</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {/* Pricing model toggle */}
            <div className={`${field} sm:col-span-2`}>
              <Label>Pricing model</Label>
              {/* The two labels total ~380px side by side — wider than a 375px
                  phone. Stacked full-width below `sm`, inline segmented control
                  from `sm` up (unchanged on desktop). */}
              <div className="flex w-full flex-col rounded-md border p-0.5 text-sm sm:inline-flex sm:w-auto sm:flex-row">
                <button
                  type="button"
                  onClick={() => switchFoodMode("WITH_FOOD")}
                  className={`rounded px-3 py-1.5 font-medium transition ${foodMode === "WITH_FOOD" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
                >
                  With Food (per plate)
                </button>
                <button
                  type="button"
                  onClick={() => switchFoodMode("HALL_ONLY")}
                  className={`rounded px-3 py-1.5 font-medium transition ${foodMode === "HALL_ONLY" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
                >
                  Without Food (hall per hour)
                </button>
              </div>
              <p className="text-xs text-muted-foreground">
                {foodMode === "WITH_FOOD"
                  ? "Food charged per plate × guests. No separate hall charge."
                  : "Hall charged per hour (min 4 hours). No per-plate food charge."}
              </p>
            </div>

            {foodMode === "WITH_FOOD" ? (
              <>
                {/* Food */}
                <div className={field}>
                  <Label>Food plan (per plate × guests)</Label>
                  <Select value={foodPackageId || NONE} onValueChange={(v) => setFoodPackageId(v === NONE ? "" : v)}>
                    <SelectTrigger className="w-full min-w-0 [&>span]:truncate"><SelectValue placeholder="No food" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>No food</SelectItem>
                      {QUOTE_CATALOG.food.map((f) => (
                        <SelectItem key={f.id} value={f.id}>{f.label} — ₹{f.perPlate}/plate</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className={field}>
                  <Label>Per-plate override (optional)</Label>
                  <Input type="number" min={0} value={foodOverride} onChange={(e) => setFoodOverride(e.target.value)} placeholder="Negotiated rate" />
                </div>
              </>
            ) : (
              <>
                {/* Hall (per hour) */}
                <div className={field}>
                  <Label>Hall charge (per hour)</Label>
                  <Select value={hallRate || NONE} onValueChange={(v) => setHallRate(v === NONE ? "" : v)}>
                    <SelectTrigger className="w-full min-w-0 [&>span]:truncate"><SelectValue placeholder="Select hall rate" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Select hall rate</SelectItem>
                      {QUOTE_CATALOG.hallRates.map((r) => (
                        <SelectItem key={r} value={String(r)}>Hall — ₹{r.toLocaleString("en-IN")}/hr</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className={field}>
                  <Label>Hours (min 4)</Label>
                  <Input type="number" min={4} value={hallHours} onChange={(e) => setHallHours(e.target.value)} placeholder="4" />
                </div>
                {hallOnlyNoRate && (
                  <p className="text-meta text-warning sm:col-span-2">
                    This hall has no GST rates set up, so the quote uses 5%. Hall rent on its own is {HALL_RENT_GST_PCT}%.
                  </p>
                )}
                {hallOnlyWithCatering && (
                  <p className="text-meta text-muted-foreground sm:col-span-2">
                    This quote includes catering. The GST rate chosen above applies to the food lines too.
                  </p>
                )}
              </>
            )}

            {/* Decor */}
            <div className={field}>
              <Label>Decor plan (fixed)</Label>
              <Select value={decorId || NONE} onValueChange={(v) => setDecorId(v === NONE ? "" : v)}>
                <SelectTrigger className="w-full min-w-0 [&>span]:truncate"><SelectValue placeholder="No decor" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No decor</SelectItem>
                  {QUOTE_CATALOG.decor.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.label} — {inr(d.amount)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Photography */}
            <div className={field}>
              <Label>Photography / Videography</Label>
              <Select value={photographyId || NONE} onValueChange={(v) => setPhotographyId(v === NONE ? "" : v)}>
                <SelectTrigger className="w-full min-w-0 [&>span]:truncate"><SelectValue placeholder="None" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>None</SelectItem>
                  {QUOTE_CATALOG.photography.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.label}{p.amount != null ? ` — ${inr(p.amount)}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {photographyId === "other" && (
                <Input type="number" min={0} value={photoCustom} onChange={(e) => setPhotoCustom(e.target.value)} placeholder="Custom amount" className="mt-1.5" />
              )}
            </div>

            {/* Cake */}
            <div className={field}>
              <Label>Cake plan (rate/kg × kg)</Label>
              <Select value={cakeId || NONE} onValueChange={(v) => setCakeId(v === NONE ? "" : v)}>
                <SelectTrigger className="w-full min-w-0 [&>span]:truncate"><SelectValue placeholder="No cake" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No cake</SelectItem>
                  {QUOTE_CATALOG.cake.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.label} — ₹{c.ratePerKg}/kg</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className={field}>
              <Label>Cake quantity (kg)</Label>
              <Input type="number" min={0} step="0.5" value={cakeKg} onChange={(e) => setCakeKg(e.target.value)} placeholder="e.g. 3" />
            </div>

            {/* Drinks */}
            <div className={field}>
              <Label>Drinks (per person × guests)</Label>
              <Input type="number" min={0} value={drinksPerPerson} onChange={(e) => setDrinksPerPerson(e.target.value)} placeholder="Per-person rate" />
            </div>

            {/* Accommodation */}
            <div className={field}>
              <Label>Hotel rooms</Label>
              <div className="flex gap-2">
                <Input type="number" min={0} value={rooms} onChange={(e) => setRooms(e.target.value)} placeholder="Rooms" />
                <Input type="number" min={0} value={roomCharge} onChange={(e) => setRoomCharge(e.target.value)} placeholder="₹/room" />
              </div>
            </div>

            {/* Activities */}
            <div className="sm:col-span-2 space-y-2">
              <Label>Activities (fixed)</Label>
              <div className="flex flex-wrap gap-4">
                {QUOTE_CATALOG.activity.map((a) => (
                  <label key={a.id} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={activityIds.includes(a.id)} onCheckedChange={() => toggleActivity(a.id)} />
                    {a.label} — {inr(a.amount)}
                  </label>
                ))}
              </div>
            </div>

            <div className={field}>
              <Label>Discount %</Label>
              <Input type="number" min={0} max={100} value={discountPct} onChange={(e) => setDiscountPct(e.target.value)} placeholder="0" />
            </div>
          </CardContent>
        </Card>

        {/* Vendor packages — repeatable line items, multiple per category */}
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Vendor packages</CardTitle>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={addPackageLine}>
                <Plus className="h-4 w-4" /> Add package
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addCustomLine}
                disabled={customLines.length >= MAX_CUSTOM_LINES}
              >
                <Plus className="h-4 w-4" /> Add custom item
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {packageLines.length === 0 ? (
              customLines.length > 0 ? null : <p className="text-sm text-muted-foreground">
                Add vendor packages (catering, decor, photography…) as separate priced lines.
                You can add several — including more than one from the same category. For anything
                not in the catalogue, use Add custom item.
              </p>
            ) : (
              packageLines.map((line) => {
                const opt = optById.get(line.vendorPackageId);
                const qty = Math.max(0, Math.floor(line.qty || 0));
                const { gross, lineDiscount, amount } = computePackageLine(line);
                const minPax = opt?.minPax ?? line.minPax ?? null;
                const belowMin = minPax != null && qty < minPax;
                const capRupees = maxDiscountRupees(opt, gross);
                const discountAllowed = opt ? opt.maxDiscountValue != null && !!opt.maxDiscountType : false;
                const overCap = lineDiscount - capRupees > 1;
                // Package was picked but is no longer among the active options
                // (inactive/deleted). Flag the row and drop it from the total.
                const isUnavailable = pkgLoaded && !!line.vendorPackageId && !opt;
                return (
                  <div
                    key={line.id}
                    className={`rounded-xl border p-3.5 space-y-3 ${isUnavailable ? "border-destructive" : ""}`}
                  >
                    <div className="flex items-start gap-2">
                      <div className="flex-1 space-y-1.5">
                        <Label>Package</Label>
                        <Select
                          value={line.vendorPackageId || NONE}
                          onValueChange={(v) => v !== NONE && pickPackage(line.id!, v)}
                        >
                          <SelectTrigger className="w-full min-w-0 [&>span]:truncate">
                            <SelectValue placeholder={pkgOptions.length ? "Choose a package" : "No active packages"} />
                          </SelectTrigger>
                          <SelectContent>
                            {pkgByCategory.map(([cat, opts]) => (
                              <SelectGroup key={cat}>
                                <SelectLabel>{cat}</SelectLabel>
                                {opts.map((o) => (
                                  <SelectItem key={o.id} value={o.id}>
                                    {o.name} — {inr(o.customerPrice)} · {o.vendorName}
                                  </SelectItem>
                                ))}
                              </SelectGroup>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="mt-6 text-destructive hover:text-destructive"
                        onClick={() => removePackageLine(line.id!)}
                        aria-label="Remove package line"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>

                    {isUnavailable && (
                      <p className="text-xs text-destructive">
                        This package is no longer available — please re-select. It
                        won&apos;t be counted in the total until you do.
                      </p>
                    )}

                    {opt && (
                      <>
                        <div className="grid gap-3 sm:grid-cols-3">
                          <div className="space-y-1.5">
                            <Label>Revised cost (₹/unit)</Label>
                            <Input
                              type="number"
                              min={0}
                              value={line.revisedUnitPrice != null ? String(line.revisedUnitPrice) : ""}
                              onChange={(e) => patchPackageLine(line.id!, { revisedUnitPrice: num(e.target.value) })}
                              placeholder={String(line.unitPrice)}
                            />
                            {(() => {
                              const revised = line.revisedUnitPrice ?? 0;
                              const adjusted = revised > 0 && Math.abs(revised - line.unitPrice) > 0.5;
                              return (
                                <p className="text-xs text-muted-foreground">
                                  {adjusted ? (
                                    <>
                                      Catalog <span className="line-through">{inr(line.unitPrice)}</span>
                                      <span className="text-warning ml-1 font-medium">
                                        · adjusted {revised > line.unitPrice ? "up" : "down"}
                                      </span>
                                    </>
                                  ) : (
                                    <>Catalog {inr(line.unitPrice)}</>
                                  )}
                                </p>
                              );
                            })()}
                          </div>
                          <div className="space-y-1.5">
                            <Label>Qty / units *</Label>
                            <Input
                              type="number"
                              min={minPax ?? 1}
                              value={String(line.qty ?? "")}
                              onChange={(e) => patchPackageLine(line.id!, { qty: num(e.target.value) })}
                              className={belowMin ? "border-destructive" : ""}
                            />
                            <p className={`text-xs ${belowMin ? "text-destructive" : "text-muted-foreground"}`}>
                              {minPax != null ? `Min ${minPax} pax/units` : "No minimum"}
                              {opt.priceUnit ? ` · ${opt.priceUnit.replace(/_/g, " ").toLowerCase()}` : ""}
                            </p>
                          </div>
                          <div className="space-y-1.5">
                            <Label>Line total</Label>
                            <Input value={inr(amount)} readOnly disabled />
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1.5">
                            <Label>Discount type</Label>
                            <Select
                              value={line.discountType ?? NONE}
                              onValueChange={(v) =>
                                patchPackageLine(line.id!, {
                                  discountType: v === NONE ? undefined : (v as PackageDiscountType),
                                  discountValue: v === NONE ? undefined : line.discountValue,
                                })
                              }
                              disabled={!discountAllowed}
                            >
                              <SelectTrigger className="w-full min-w-0 [&>span]:truncate">
                                <SelectValue placeholder={discountAllowed ? "No discount" : "Not allowed"} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={NONE}>No discount</SelectItem>
                                <SelectItem value="PERCENT">Percentage (%)</SelectItem>
                                <SelectItem value="AMOUNT">Amount (₹)</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1.5">
                            <Label>Discount value</Label>
                            <Input
                              type="number"
                              min={0}
                              value={line.discountValue != null ? String(line.discountValue) : ""}
                              onChange={(e) => patchPackageLine(line.id!, { discountValue: num(e.target.value) })}
                              disabled={!discountAllowed || !line.discountType}
                              placeholder="0"
                              className={overCap ? "border-destructive" : ""}
                            />
                            <p className={`text-xs ${overCap ? "text-destructive" : "text-muted-foreground"}`}>
                              {discountAllowed
                                ? `Cap: ${opt.maxDiscountType === "PERCENT" ? `${opt.maxDiscountValue}%` : inr(opt.maxDiscountValue ?? 0)}`
                                : "This package doesn't allow a discount"}
                              {lineDiscount > 0 ? ` · − ${inr(lineDiscount)}` : ""}
                            </p>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            )}

            {customLines.length > 0 && (
              <div className="space-y-3">
                <p className="text-sm font-medium">
                  Custom items <span className="font-normal text-muted-foreground">· not in the catalogue, priced by you</span>
                </p>
                {customLines.map((c) => {
                  const unit = Number.isFinite(c.unitPrice) ? (c.unitPrice as number) : 0;
                  const qty = Math.max(0, Math.floor(c.qty || 0));
                  const total = customLineAmount({ amount: 0, unitPrice: unit, qty });
                  return (
                    <div key={c.id} className="space-y-3 rounded-xl border border-dashed p-3.5">
                      <div className="flex items-start gap-2">
                        <div className="flex-1 space-y-1.5">
                          <Label>Item name</Label>
                          <Input
                            value={c.label}
                            maxLength={MAX_CUSTOM_LINE_LABEL}
                            onChange={(e) => patchCustomLine(c.id!, { label: e.target.value })}
                            placeholder="e.g. Live band, Magic show, Extra LED wall"
                          />
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="mt-6 text-destructive hover:text-destructive"
                          onClick={() => removeCustomLine(c.id!)}
                          aria-label="Remove custom item"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="space-y-1.5">
                          <Label>Price (₹/unit)</Label>
                          <Input
                            type="number"
                            min={0}
                            value={c.unitPrice ? String(c.unitPrice) : ""}
                            onChange={(e) => patchCustomLine(c.id!, { unitPrice: num(e.target.value) })}
                            placeholder="0"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Qty</Label>
                          <Input
                            type="number"
                            min={1}
                            value={c.qty ? String(c.qty) : ""}
                            onChange={(e) => patchCustomLine(c.id!, { qty: num(e.target.value) })}
                            placeholder="1"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Line total</Label>
                          <p className="numeric flex h-9 items-center text-sm font-semibold">{inr(total)}</p>
                        </div>
                      </div>
                      {c.label.trim() && total <= 0 && (
                        <p className="text-xs text-destructive">Add a price and quantity — this item isn&apos;t counted yet.</p>
                      )}
                    </div>
                  );
                })}
                <p className="text-xs text-muted-foreground">
                  Custom items go through the normal approval and show on the quote, PDF and invoice. No vendor
                  payment is raised for them automatically.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Notes &amp; details (shown to the customer)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-xs text-muted-foreground">
              These notes appear on the quote the customer sees online. Don&apos;t
              include internal-only remarks here.
            </p>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes for the customer (e.g. inclusions, terms, special arrangements)..." rows={3} />
          </CardContent>
        </Card>
      </div>

      {/* ---- Live preview ---- */}
      <div className="lg:sticky lg:top-6 lg:self-start space-y-4">
        {/* How much to charge for this date (Muhurtham / weekend / scarcity). */}
        <DateDemandBanner
          demand={demand}
          subtotal={result.subtotal}
          taxableAmount={result.taxableAmount}
          discountPct={result.discountPct}
        />
        <Card>
          <CardHeader><CardTitle className="text-base">Live quotation</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {result.lines.length === 0 ? (
              <EmptyState
                className="py-8"
                icon={<Calculator />}
                title="Nothing quoted yet"
                description="Add packages and line items on the left — the running total appears here as you build."
              />
            ) : (
              <div className="space-y-1.5 text-sm">
                {result.lines.map((l) => (
                  <div key={l.sl} className="flex justify-between gap-2">
                    {/* min-w-0 / shrink-0: a long particular (vendor package
                        names run 40+ chars) must wrap, never squeeze the money. */}
                    <span className="min-w-0 text-muted-foreground">{l.particulars}</span>
                    <span className="numeric shrink-0 font-medium">{inr(l.amount)}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="border-t pt-3 space-y-1.5 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span className="numeric">{inr(result.subtotal)}</span></div>
              {result.discountAmount > 0 && (
                <div className="text-success flex justify-between"><span>Discount ({result.discountPct}%)</span><span className="numeric">− {inr(result.discountAmount)}</span></div>
              )}
              {mustPickOutsideRate ? (
                <div className="flex justify-between"><span className="text-muted-foreground">GST</span><span className="text-destructive">Choose the GST rate</span></div>
              ) : (
                <div className="flex justify-between"><span className="text-muted-foreground">GST ({pct(result.taxRate)})</span><span className="numeric">{inr(result.tax)}</span></div>
              )}
              <div className="mt-1 flex items-baseline justify-between gap-4 border-t pt-3">
                <span className="text-[12px] font-semibold text-muted-foreground">Grand Total</span>
                <span className="numeric text-lg font-bold tracking-[-0.02em]">{mustPickOutsideRate ? "—" : inr(result.grandTotal)}</span>
              </div>
            </div>
            {result.grandTotal > 0 && !mustPickOutsideRate && (
              <div className="border-t pt-3 space-y-1.5">
                <p className="text-[12px] font-semibold text-muted-foreground">Payment schedule</p>
                {result.paymentSchedule.map((p, i) => (
                  <div key={i} className="flex justify-between gap-2 text-xs">
                    <span className="min-w-0 text-muted-foreground">{p.label} ({p.pct}%)</span>
                    <span className="numeric shrink-0">{inr(p.amount)}</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {isRevise ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <PencilLine className="h-4 w-4" /> Save changes
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="revision-reason">
                  Reason for change <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  id="revision-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={3}
                  placeholder="e.g. Customer confirmed 350 guests on call; veg buffet rate revised"
                />
              </div>
              <p className="rounded-md bg-amber-50 px-2.5 py-1.5 text-meta text-amber-800 ring-1 ring-amber-200/80 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-800/50">
                {revise?.hasInvoice
                  ? "Linked invoice will be updated. If the customer has already paid, the difference is spread over the unpaid instalments; the total can't go below what has been paid."
                  : "The quote is changed in place and keeps its approval. The change is recorded in its revision history."}
              </p>
              <div className="flex flex-col gap-2">
                <button type="button" className={`${LOOK_BUTTON_MAIN} w-full pointer-coarse:min-h-11`} onClick={saveRevision} disabled={saving || reason.trim().length < MIN_REVISION_REASON_LENGTH}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  Save changes
                </button>
                <button type="button" className={`${LOOK_BUTTON} w-full pointer-coarse:min-h-11`} onClick={() => revise?.onCancel()} disabled={saving}>
                  <X className="h-4 w-4" /> Cancel
                </button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="flex flex-col gap-2">
            <button type="button" className={`${LOOK_BUTTON_MAIN} w-full pointer-coarse:min-h-11`} onClick={() => save(true)} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Save &amp; submit for approval
            </button>
            <button type="button" className={`${LOOK_BUTTON} w-full pointer-coarse:min-h-11`} onClick={() => save(false)} disabled={saving}>
              <Save className="h-4 w-4 text-primary" /> Save draft
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
