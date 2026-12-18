"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { NotCustomerRow } from "@/actions/caller-type.actions";
import { NotCustomersList } from "../../not-customers/_components/not-customers-list";

/** What a lead's page shows once its caller is marked vendor, staff or other. */
export function NotCustomerNotice({ row, canUndo }: { row: NotCustomerRow; canUndo: boolean }) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-foreground">This caller is not a customer</h1>
        <p className="mt-1 text-body text-muted-foreground">
          The lead is closed and left out of the reports. New calls from this number are still logged, but won&rsquo;t
          make a lead.
        </p>
      </div>
      <NotCustomersList rows={[row]} canUndo={canUndo} />
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm">
          <Link href="/leads">Back to leads</Link>
        </Button>
        <Button asChild size="sm" variant="outline">
          <Link href="/leads/not-customers">See all not customers</Link>
        </Button>
      </div>
    </div>
  );
}
