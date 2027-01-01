"use client";

// ============================================================
// Enquiry filter bar — creation-date range + enquiry status. Writes state to
// the URL (?from=&to=&status=) so the server page re-queries, mirroring the BD
// filter-rail pattern.
//
// It draws as ONE button in the list card's toolbar (plum while a filter is
// on, with the count). The controls are declared ONCE (`controls`) and open in
// a popover on a laptop and in a bottom sheet on a phone, so the two layouts
// cannot drift apart.
// ============================================================

import { useCallback, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, Loader2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { LOOK_LABEL, LOOK_TOOL, LOOK_TOOL_ON } from "@/lib/ui/workspace-look";
import { ENQUIRY_STATUS_OPTIONS } from "./enquiry-status";
import { ENQUIRY_SOURCE_OPTIONS } from "@/lib/enquiry-source";

/** The count of filters in use, on the button. */
const COUNT_BADGE =
  "min-w-5 rounded-[6px] bg-primary px-[5px] py-0.5 text-center text-[11px] font-semibold leading-[1.35] tabular-nums text-primary-foreground";
/** "Clear": a quiet text button the same height as the tool beside it. */
const CLEAR =
  "inline-flex h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-[10px] px-2 text-[12.7px] font-semibold text-muted-foreground outline-none transition-colors hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-[38px]";

const ALL_STATUSES = "ALL";
const ALL_VENUES = "ALL";
const UNASSIGNED_VENUE = "UNASSIGNED";
const ALL_SOURCES = "ALL";
const NO_SOURCE = "NONE";

export function EnquiryFilterBar({
  venues,
}: {
  /** Active halls/properties for the assignment filter. */
  venues: { id: string; name: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [sheetOpen, setSheetOpen] = useState(false);

  const from = sp.get("from") ?? "";
  const to = sp.get("to") ?? "";
  const status = sp.get("status") ?? ALL_STATUSES;
  const venue = sp.get("venue") ?? ALL_VENUES;
  const source = sp.get("source") ?? ALL_SOURCES;
  const activeCount =
    (from ? 1 : 0) +
    (to ? 1 : 0) +
    (status !== ALL_STATUSES ? 1 : 0) +
    (venue !== ALL_VENUES ? 1 : 0) +
    (source !== ALL_SOURCES ? 1 : 0);
  const isFiltered = activeCount > 0;

  const push = useCallback(
    (next: Record<string, string | null>) => {
      const params = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(next)) {
        if (v === null || v === "") params.delete(k);
        else params.set(k, v);
      }
      const qs = params.toString();
      startTransition(() =>
        router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
      );
    },
    [sp, pathname, router]
  );

  const clearAll = () =>
    push({ from: null, to: null, status: null, venue: null, source: null });

  // Declared once; drawn in the popover on a laptop and in the sheet on a phone.
  const controls = (
    <>
      <div className="space-y-1.5">
        <p className={LOOK_LABEL}>Created</p>
        <div className="flex items-center gap-1.5">
          <Input
            type="date"
            aria-label="Created from"
            value={from}
            // An empty bound is open-ended, so max/min only clamp when both are set.
            max={to || undefined}
            className="h-10 w-full min-w-0 flex-1"
            onChange={(e) => push({ from: e.target.value })}
          />
          <span className="shrink-0 text-sm text-muted-foreground">to</span>
          <Input
            type="date"
            aria-label="Created to"
            value={to}
            min={from || undefined}
            className="h-10 w-full min-w-0 flex-1"
            onChange={(e) => push({ to: e.target.value })}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <p className={LOOK_LABEL}>Enquiry status</p>
        <Select value={status} onValueChange={(v) => push({ status: v === ALL_STATUSES ? null : v })}>
          <SelectTrigger className="h-10 w-full" aria-label="Enquiry status filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_STATUSES}>All statuses</SelectItem>
            {ENQUIRY_STATUS_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <p className={LOOK_LABEL}>Hall / property</p>
        <Select value={venue} onValueChange={(v) => push({ venue: v === ALL_VENUES ? null : v })}>
          <SelectTrigger className="h-10 w-full" aria-label="Hall / Property filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_VENUES}>All halls / properties</SelectItem>
            <SelectItem value={UNASSIGNED_VENUE}>Unassigned</SelectItem>
            {venues.map((v) => (
              <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <p className={LOOK_LABEL}>Lead source</p>
        <Select value={source} onValueChange={(v) => push({ source: v === ALL_SOURCES ? null : v })}>
          <SelectTrigger className="h-10 w-full" aria-label="Lead source filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_SOURCES}>All lead sources</SelectItem>
            {ENQUIRY_SOURCE_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
            ))}
            <SelectItem value={NO_SOURCE}>Not recorded</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </>
  );

  // One toolbar button in the list card's look; plum while a filter is on.
  const triggerClass = `${LOOK_TOOL} ${isFiltered ? LOOK_TOOL_ON : ""}`;
  const triggerInner = (
    <>
      <CalendarDays className="size-4" aria-hidden />
      Date, status, hall
      {isFiltered && <span className={COUNT_BADGE}>{activeCount}</span>}
      {pending && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
    </>
  );

  return (
    <>
      {/* Phone: the button opens a bottom sheet holding the controls. */}
      <div className="flex items-center gap-1.5 md:hidden">
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetTrigger asChild>
            <button type="button" className={triggerClass}>
              {triggerInner}
            </button>
          </SheetTrigger>
          <SheetContent
            side="bottom"
            className="max-h-[85dvh] overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          >
            <SheetHeader className="pb-0">
              <SheetTitle>Filter enquiries</SheetTitle>
            </SheetHeader>
            <div className="space-y-4 px-5">{controls}</div>
            <div className="flex gap-2 px-5 pb-5">
              {isFiltered && (
                <Button variant="outline" className="flex-1" onClick={clearAll}>
                  <X className="size-3.5" /> Clear all
                </Button>
              )}
              <Button className="flex-1" onClick={() => setSheetOpen(false)}>
                Show results
              </Button>
            </div>
          </SheetContent>
        </Sheet>
        {isFiltered && (
          <button type="button" aria-label="Clear filters" className={CLEAR} onClick={clearAll}>
            <X className="size-3.5" aria-hidden /> Clear
          </button>
        )}
      </div>

      {/* Laptop: the same button opens the same controls in a popover. */}
      <div className="hidden items-center gap-1.5 md:flex">
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className={triggerClass}>
              {triggerInner}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={8} className="w-[340px] space-y-4 p-4">
            {controls}
          </PopoverContent>
        </Popover>
        {isFiltered && (
          <button type="button" aria-label="Clear filters" className={CLEAR} onClick={clearAll}>
            <X className="size-3.5" aria-hidden /> Clear
          </button>
        )}
      </div>
    </>
  );
}
