import Link from "next/link";
import { SlidersHorizontal } from "lucide-react";
import { previousRange, type DashboardFilter } from "@/lib/hr-ops/dashboards";
import { currentRange, filterQuery } from "@/lib/hr-ops/dashboard-query";
import type { FilterOptions } from "@/actions/hr-ops-dashboard.actions";

// ============================================================
// The dashboard filters (spec 10.1). Up front: the period chips and one line
// saying which filters are on. Behind "Filters": a custom range, company,
// department, location, person, priority, and the person's saved views. A
// plain GET form: the address holds the filter (ids only), so every view can
// be bookmarked, saved and opened from a link, and the drill-downs carry the
// same filter.
// ============================================================

const PRIORITY_LABEL: Record<string, string> = { CRITICAL: "Critical", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };

/** The filters that are on, in words ("Sales · Priority: High"); empty when none. */
export function activeFilterWords(filter: DashboardFilter, options: FilterOptions): string[] {
  const name = (list: { id: string; label: string }[], id: string) => list.find((x) => x.id === id)?.label ?? "one selected";
  const out: string[] = [];
  for (const id of filter.companyIds ?? []) out.push(name(options.companies, id));
  for (const id of filter.departmentIds ?? []) out.push(name(options.departments, id));
  for (const l of filter.locations ?? []) out.push(l);
  for (const id of filter.people ?? []) out.push(name(options.people, id));
  for (const p of filter.priorities ?? []) out.push(`Priority: ${PRIORITY_LABEL[p] ?? p}`);
  return out;
}

export function FilterBar({ path, filter, options, showPriority = true, children }: { path: string; filter: DashboardFilter; options: FilterOptions; showPriority?: boolean; children?: React.ReactNode }) {
  const now = filter.asOf;
  const presets = [
    { label: "Today", r: currentRange("DAY", now) },
    { label: "This week", r: currentRange("WEEK", now) },
    { label: "This month", r: currentRange("MONTH", now) },
    { label: "Last month", r: previousRange(currentRange("MONTH", now)) },
  ];
  const dims = { companyIds: filter.companyIds, departmentIds: filter.departmentIds, locations: filter.locations, people: filter.people, priorities: filter.priorities };
  const current = `${filter.range.kind}:${filter.range.key}`;
  const onPreset = presets.some((p) => `${p.r.kind}:${p.r.key}` === current);
  const words = activeFilterWords(filter, options);
  const sel = "h-10 w-full rounded-md border bg-background px-2 text-detail text-foreground sm:h-9 sm:w-auto";
  const field = "grid gap-1 text-meta text-muted-foreground";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {presets.map((p) => {
          const on = `${p.r.kind}:${p.r.key}` === current;
          return (
            <Link key={p.label} href={`${path}?${filterQuery(p.r, dims)}`} className={`rounded-lg border px-3 py-1.5 text-detail ${on ? "border-primary bg-primary/5 font-medium" : "hover:bg-muted/40"}`} aria-current={on ? "true" : undefined}>
              {p.label}
            </Link>
          );
        })}
        {!onPreset && <span className="rounded-lg border border-primary bg-primary/5 px-3 py-1.5 text-detail font-medium">{filter.range.label}</span>}
      </div>
      <details className="group rounded-xl border bg-card">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2 text-detail [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <SlidersHorizontal className="size-4" aria-hidden /> Filters
          </span>
          <span className="min-w-0 text-muted-foreground">{words.length ? words.join(" · ") : "Everyone I can see"}</span>
          <span className="ml-auto text-meta text-muted-foreground group-open:hidden">Change</span>
          <span className="ml-auto hidden text-meta text-muted-foreground group-open:inline">Hide</span>
        </summary>
        <div className="space-y-3 border-t p-3">
          <form method="get" action={path} className="grid gap-3 sm:flex sm:flex-wrap sm:items-end">
            <label className={field}>
              From
              <input type="date" name="from" defaultValue={filter.range.kind === "CUSTOM" ? filter.range.key.split("..")[0] : ""} className={sel} />
            </label>
            <label className={field}>
              To
              <input type="date" name="to" defaultValue={filter.range.kind === "CUSTOM" ? filter.range.key.split("..")[1] : ""} className={sel} />
            </label>
            {/* Without from/to the current period is kept. */}
            <input type="hidden" name="range" value={current} />
            <label className={field}>
              Company
              <select name="company" defaultValue={filter.companyIds?.[0] ?? ""} className={sel}>
                <option value="">All I can see</option>
                {options.companies.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
            <label className={field}>
              Department
              <select name="department" defaultValue={filter.departmentIds?.[0] ?? ""} className={sel}>
                <option value="">All departments</option>
                {options.departments.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
            </label>
            {(options.locations.length > 0 || (filter.locations?.length ?? 0) > 0) && (
              <label className={field}>
                Location
                <select name="location" defaultValue={filter.locations?.[0] ?? ""} className={sel}>
                  <option value="">All locations</option>
                  {Array.from(new Set([...options.locations, ...(filter.locations ?? [])])).map((l) => <option key={l} value={l}>{l}</option>)}
                </select>
              </label>
            )}
            {options.people.length > 0 && (
              <label className={field}>
                Person
                <select name="person" defaultValue={filter.people?.[0] ?? ""} className={sel}>
                  <option value="">Everyone</option>
                  {options.people.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
            )}
            {showPriority && (
              <label className={field}>
                Priority
                <select name="priority" defaultValue={filter.priorities?.[0] ?? ""} className={sel}>
                  <option value="">Any priority</option>
                  {["CRITICAL", "HIGH", "MEDIUM", "LOW"].map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
                </select>
              </label>
            )}
            <div className="flex gap-2">
              <button type="submit" className="h-10 flex-1 rounded-md border border-primary bg-primary px-3 text-detail font-medium text-primary-foreground hover:bg-primary/90 sm:h-9 sm:flex-none">Apply</button>
              <Link href={path} className="inline-flex h-10 flex-1 items-center justify-center rounded-md border px-3 text-detail hover:bg-muted/40 sm:h-9 sm:flex-none">Clear</Link>
            </div>
          </form>
          {children}
        </div>
      </details>
    </div>
  );
}
