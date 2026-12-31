import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { getRentalItems } from "@/actions/rental.actions";
import { PageHeader } from "@/components/layout/page-header";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { PageHelp } from "@/lib/page-help";
import { RentalItemsTable } from "./_components/rental-items-table";

export const metadata: Metadata = { title: "Equipment Rentals" };

// ============================================================
// Equipment Rentals List Page
// ============================================================

export default async function RentalsPage() {
  const result = await getRentalItems();

  const items = result.success ? result.data.data : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Equipment rentals"
        help={<PageHelp id="rentals" />}
        description="Manage your rental equipment catalog and bookings."
      >
        <Link href="/rentals/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" />
          New rental item
        </Link>
      </PageHeader>
      <RentalItemsTable data={items} />
    </div>
  );
}
