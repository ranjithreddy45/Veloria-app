"use client";

import { useRouter } from "next/navigation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { KraDocEmployee } from "@/actions/hr-kra-doc.actions";

/** Switch whose KRA documents are shown (HR, KRA managers, reporting managers). */
export function KraEmployeePicker({
  employees,
  value,
  basePath = "/me/kra",
}: {
  employees: KraDocEmployee[];
  value: string;
  /** The page to reload with ?employee= (My KRA, or the KRA Scorecards page). */
  basePath?: string;
}) {
  const router = useRouter();
  return (
    <Select
      value={value}
      onValueChange={(id) => router.push(`${basePath}?employee=${encodeURIComponent(id)}`, { scroll: false })}
    >
      <SelectTrigger className="h-9 w-full sm:w-[320px]" aria-label="Employee">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {employees.map((e) => (
          <SelectItem key={e.id} value={e.id}>
            {e.isSelf ? `${e.name} (you)` : e.name}
            {e.empCode ? ` · ${e.empCode}` : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
