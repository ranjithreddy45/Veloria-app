import type { Metadata } from "next";
import { PhoneOff } from "lucide-react";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { getNotCustomers } from "@/actions/caller-type.actions";
import { PageHeader } from "@/components/layout/page-header";
import { NotCustomersList } from "./_components/not-customers-list";

export const metadata: Metadata = { title: "Not customers" };
export const dynamic = "force-dynamic";

export default async function NotCustomersPage() {
  const [session, result] = await Promise.all([auth(), getNotCustomers()]);
  const canUndo = hasPermission(session?.user?.role ?? "", "leads:update");
  return (
    <div className="space-y-5">
      <PageHeader
        title="Not customers"
        eyebrow="CRM · Leads"
        description="Callers marked as a vendor, staff or other. Their calls are still logged, but they never become a lead and get no automatic message."
      />
      {!result.success ? (
        <p className="surface-glass rounded-[22px] py-12 text-center text-body text-muted-foreground">{result.error}</p>
      ) : result.data.length === 0 ? (
        <div className="surface-glass flex flex-col items-center gap-2 rounded-[22px] px-4 py-16 text-center">
          <PhoneOff className="size-6 text-muted-foreground/60" strokeWidth={1.5} />
          <p className="text-body font-medium text-foreground">Nobody here yet</p>
          <p className="max-w-md text-detail text-muted-foreground">
            On a lead that came from a call, answer &ldquo;Who was this call?&rdquo; with Vendor, Staff or Other and the
            caller is listed here.
          </p>
        </div>
      ) : (
        <NotCustomersList rows={result.data} canUndo={canUndo} />
      )}
    </div>
  );
}
