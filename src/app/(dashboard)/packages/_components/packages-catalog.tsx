"use client";

import * as React from "react";
import { PackageIcon } from "lucide-react";

import { formatINR } from "@/lib/utils";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { ListSearch } from "@/components/ui/list-card";
import { LOOK_CARD } from "@/lib/ui/workspace-look";
import { EmptyState } from "@/components/ui/empty-state";
import {
  SegmentedControl,
  type SegmentOption,
} from "@/components/ui/segmented-control";
import { PackageCard } from "./package-card";

// ============================================================
// PackagesCatalog — colorful summary strip + category filter + card grid.
// Client component (filter state). Visual-only; no data fetching here.
// ============================================================

interface Pkg {
  id: string;
  name: string;
  description: string | null;
  eventType: string | null;
  basePrice: number;
  tier: string;
  isActive: boolean;
  imageUrl: string | null;
  _count: { items: number };
}

interface PackagesCatalogProps {
  packages: Pkg[];
}

const ALL = "__all__";

export function PackagesCatalog({ packages }: PackagesCatalogProps) {
  const [eventType, setEventType] = useRememberedState<string>("packages-catalog:event-type", ALL, {
    accept: (v) => v === ALL || packages.some((p) => p.eventType === v),
  });

  // Distinct event types (the natural catalog "category").
  const categories = React.useMemo(() => {
    const set = new Set<string>();
    for (const p of packages) {
      if (p.eventType) set.add(p.eventType);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [packages]);

  // The search box only narrows the packages already on the page.
  const [query, setQuery] = React.useState("");
  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return packages.filter((p) => {
      if (eventType !== ALL && p.eventType !== eventType) return false;
      if (!q) return true;
      return `${p.name} ${p.description ?? ""} ${p.eventType ?? ""} ${p.tier}`.toLowerCase().includes(q);
    });
  }, [packages, eventType, query]);

  // Summary stats (existing data only).
  const total = packages.length;
  const active = packages.filter((p) => p.isActive).length;
  const priced = packages.filter((p) => p.basePrice > 0);
  const minPrice = priced.length
    ? Math.min(...priced.map((p) => p.basePrice))
    : 0;
  const maxPrice = priced.length
    ? Math.max(...priced.map((p) => p.basePrice))
    : 0;

  const priceValue =
    priced.length === 0
      ? "—"
      : minPrice === maxPrice
        ? formatINR(minPrice)
        : `${formatINR(minPrice)} – ${formatINR(maxPrice)}`;

  const filterOptions: SegmentOption<string>[] = [
    { value: ALL, label: "All" },
    ...categories.map((c) => ({ value: c, label: c })),
  ];

  return (
    <div className="space-y-5">
      {/* The four numbers, joined into one strip */}
      <MetricStrip>
        <StatTile label="Total packages" value={total} sub="In the catalogue" />
        <StatTile label="Active" value={active} sub={`${total - active} inactive`} />
        <StatTile label="Categories" value={categories.length} sub={categories.length === 1 ? "Package group" : "Package groups"} />
        <StatTile label="Price range" value={<span className="text-[19px] sm:text-[21px]">{priceValue}</span>} sub="Base price" />
      </MetricStrip>

      {/* Occasion switch on the left, search on the right */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {categories.length > 0 ? (
          <SegmentedControl
            options={filterOptions}
            value={eventType}
            onChange={setEventType}
            ariaLabel="Filter packages by category"
            size="sm"
            // The occasions do not fit a phone: the switch scrolls sideways inside its own track
            // (before, its last word pushed the whole page sideways).
            className="max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>button]:shrink-0"
          />
        ) : (
          <span />
        )}
        <div className="flex w-full items-center gap-3 sm:w-auto">
          <span className="shrink-0 text-[12.5px] text-muted-foreground tabular-nums max-sm:order-2">
            {filtered.length} {filtered.length === 1 ? "package" : "packages"}
          </span>
          <ListSearch
            placeholder="Search packages"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="sm:w-[246px] md:flex-none"
          />
        </div>
      </div>

      {/* Grid */}
      {filtered.length === 0 ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<PackageIcon className="size-5" />}
            title="No package matches"
            description="Try another occasion or a different search, or add a new package."
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 lg:gap-5">
          {filtered.map((pkg) => (
            <PackageCard key={pkg.id} pkg={pkg} />
          ))}
        </div>
      )}
    </div>
  );
}
