"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { ListSearch, ListToolbar, listToolClass } from "@/components/ui/list-card";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { EMPLOYEE_STATUS_LABELS } from "@/lib/hr/constants";
import { pluralNoun } from "@/lib/plural";
import { useCancelTimerOnLeave } from "@/hooks/use-cancel-timer-on-leave";
import { DirectoryExportButton } from "./directory-export-button";
import { TOOL_SELECT, TOOL_SELECT_ON } from "./look";

type Lookup = { id: string; name: string; shortCode?: string | null };

const ALL = "__all__";

export function DirectoryFilters({
  entities, verticals, departments, designations,
}: {
  entities: Lookup[]; verticals: Lookup[]; departments: Lookup[]; designations: Lookup[];
}) {
  const router = useRouter();
  const params = useSearchParams();

  const urlQ = params.get("q") ?? "";
  const [search, setSearch] = React.useState(urlQ);
  // What this box last wrote to the address. Any other change to ?q= (filters
  // put back on return, browser Back/Forward) is copied INTO the box; before,
  // the box kept its old text and then wrote it over the address.
  const lastWritten = React.useRef(urlQ);
  React.useEffect(() => {
    if (urlQ === lastWritten.current) return;
    lastWritten.current = urlQ;
    setSearch(urlQ);
  }, [urlQ]);

  // Debounced search → URL. Skipped when the box already matches the address:
  // it used to fire on every mount and rewrite the address from stale params.
  // Opening a person right after typing must not be undone by the late search.
  const timer = React.useRef<number | undefined>(undefined);
  useCancelTimerOnLeave(timer);
  React.useEffect(() => {
    const next = search.trim();
    if (next === urlQ) return;
    timer.current = window.setTimeout(() => {
      const sp = new URLSearchParams(window.location.search);
      if (next) sp.set("q", next);
      else sp.delete("q");
      sp.delete("page");
      lastWritten.current = next;
      router.replace(`/people?${sp.toString()}`);
    }, 350);
    return () => window.clearTimeout(timer.current);
  }, [search, urlQ, router]);

  function setParam(key: string, value: string) {
    const sp = new URLSearchParams(Array.from(params.entries()));
    if (value && value !== ALL) sp.set(key, value);
    else sp.delete(key);
    sp.delete("page");
    router.replace(`/people?${sp.toString()}`);
  }

  const active =
    params.get("q") || params.get("entity") || params.get("vertical") ||
    params.get("dept") || params.get("desig") || params.get("status");

  function clearAll() {
    setSearch("");
    lastWritten.current = "";
    router.replace("/people");
  }

  // The search and filters are the toolbar of the directory's list card; the
  // export of the filtered set sits at its right end.
  return (
    <ListToolbar end={<DirectoryExportButton />}>
      <ListSearch
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search name, code, email, phone"
        aria-label="Search employees"
        className="md:min-w-[200px] md:max-w-[300px]"
      />

      <FilterSelect label="Entity" value={params.get("entity") ?? ALL} onChange={(v) => setParam("entity", v)}
        options={entities.map((e) => ({ value: e.id, label: e.shortCode || e.name }))} />
      <FilterSelect label="Vertical" value={params.get("vertical") ?? ALL} onChange={(v) => setParam("vertical", v)}
        options={verticals.map((v) => ({ value: v.id, label: v.name }))} />
      <FilterSelect label="Department" value={params.get("dept") ?? ALL} onChange={(v) => setParam("dept", v)}
        options={departments.map((d) => ({ value: d.id, label: d.name }))} />
      <FilterSelect label="Designation" value={params.get("desig") ?? ALL} onChange={(v) => setParam("desig", v)}
        options={designations.map((d) => ({ value: d.id, label: d.name }))} />
      <FilterSelect label="Status" value={params.get("status") ?? ALL} onChange={(v) => setParam("status", v)}
        options={Object.entries(EMPLOYEE_STATUS_LABELS).map(([v, l]) => ({ value: v, label: l }))} />

      {active && (
        <button type="button" className={listToolClass(false, "border-transparent bg-transparent shadow-none")} onClick={clearAll}>
          <X className="size-3.5" aria-hidden /> Clear
        </button>
      )}
    </ListToolbar>
  );
}

function FilterSelect({
  label, value, onChange, options,
}: {
  label: string; value: string; onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className={value === ALL ? TOOL_SELECT : TOOL_SELECT_ON}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__all__">All {pluralNoun(label.toLowerCase())}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
