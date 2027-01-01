"use client";

import { usePathname, useRouter } from "next/navigation";
import { Table2, FileBarChart, PlusCircle } from "lucide-react";
import { ViewTabs } from "@/components/ui/view-tabs";

// The three gratuity pages, as the design's segmented switch. The open page
// comes from the address, so /report and /add never light up the ledger.
const TABS = [
  { value: "/people/gratuity", label: "Ledger", icon: Table2 },
  { value: "/people/gratuity/report", label: "Report", icon: FileBarChart },
  { value: "/people/gratuity/add", label: "Add Gratuity", icon: PlusCircle },
];

export function GratuityNav() {
  const pathname = usePathname();
  const router = useRouter();
  return (
    <ViewTabs
      variant="segment"
      label="Gratuity pages"
      value={pathname}
      onValueChange={(href) => router.push(href)}
      options={TABS}
    />
  );
}
