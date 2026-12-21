import Link from "next/link";
import { previousRange, type DashboardFilter } from "@/lib/hr-ops/dashboards";
import { currentRange, filterQuery } from "@/lib/hr-ops/dashboard-query";
import type { FilterOptions } from "@/actions/hr-ops-dashboard.actions";

// ============================================================
// The dashboard filters (spec 10.1): period presets, a custom range, and
// company, department, location, person and priority. A plain GET form: the address
// holds the filter (ids only), so every view can be bookmarked, saved and
// opened from a link, and the drill-downs carry the same filter.
// ============================================================

export function FilterBar({ path, filter, options, showPriority = true }: { path: string; filter: DashboardFilter; options: FilterOptions; showPriority?: boolean }) {
  const now = filter.asOf;
  const presets = [
    { label: "Today", r: currentRange("DAY", now) },
    { label: "This week", r: currentRange("WEEK", now) },
    { label: "Last week", r: previousRange(currentRange("WEEK", now)) },
    { label: "This month", r: currentRange("MONTH", now) },
    { label: "Last month", r: previousRange(currentRange("MONTH", now)) },
  ];
  const dims = { companyIds: filter.companyIds, departmentIds: filter.departmentIds, locations: filter.locations, people: filter.people, priorities: filter.priorities };
  const current = `${filter.range.kind}:${filter.range.key}`;
  const sel = "h-9 rounded-md border bg-background px-2 text-detail";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {presets.map((p) => {
          const on = `${p.r.kind}:${p.r.key}` === current;
          return (
            <Link key={p.label} href={`${path}?${filterQuery(p.r, dims)}`} className={`rounded-lg border px-3 py-1.5 text-detail ${on ? "border-primary bg-primary/5" : "hover:bg-muted/40"}`} aria-current={on ? "true" : undefined}>
              {p.label}
            </Link>
          );
        })}
        <span className="text-meta text-muted-foreground">Showing {filter.range.label}</span>
      </div>
      <form method="get" action={path} className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-3">
        <label className="grid gap-1 text-meta text-muted-foreground">
          From
          <input type="date" name="from" defaultValue={filter.range.kind === "CUSTOM" ? filter.range.key.split("..")[0] : ""} className={sel} />
        </label>
        <label className="grid gap-1 text-meta text-muted-foreground">
          To
          <input type="date" name="to" defaultValue={filter.range.kind === "CUSTOM" ? filter.range.key.split("..")[1] : ""} className={sel} />
        </label>
        {/* Without from/to the current period is kept. */}
        <input type="hidden" name="range" value={current} />
        <label className="grid gap-1 text-meta text-muted-foreground">
          Company
          <select name="company" defaultValue={filter.companyIds?.[0] ?? ""} className={sel}>
            <option value="">All I can see</option>
            {options.companies.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-meta text-muted-foreground">
          Department
          <select name="department" defaultValue={filter.departmentIds?.[0] ?? ""} className={sel}>
            <option value="">All departments</option>
            {options.departments.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </label>
        {(options.locations.length > 0 || (filter.locations?.length ?? 0) > 0) && (
          <label className="grid gap-1 text-meta text-muted-foreground">
            Location
            <select name="location" defaultValue={filter.locations?.[0] ?? ""} className={sel}>
              <option value="">All locations</option>
              {Array.from(new Set([...options.locations, ...(filter.locations ?? [])])).map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </label>
        )}
        {options.people.length > 0 && (
          <label className="grid gap-1 text-meta text-muted-foreground">
            Person
            <select name="person" defaultValue={filter.people?.[0] ?? ""} className={sel}>
              <option value="">Everyone</option>
              {options.people.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
        )}
        {showPriority && (
          <label className="grid gap-1 text-meta text-muted-foreground">
            Priority
            <select name="priority" defaultValue={filter.priorities?.[0] ?? ""} className={sel}>
              <option value="">Any priority</option>
              {["CRITICAL", "HIGH", "MEDIUM", "LOW"].map((p) => <option key={p} value={p}>{p[0] + p.slice(1).toLowerCase()}</option>)}
            </select>
          </label>
        )}
        <button type="submit" className="h-9 rounded-md border border-primary bg-primary px-3 text-detail font-medium text-primary-foreground hover:bg-primary/90">Apply</button>
        <Link href={path} className="h-9 rounded-md border px-3 py-2 text-detail hover:bg-muted/40">Clear</Link>
      </form>
    </div>
  );
}
