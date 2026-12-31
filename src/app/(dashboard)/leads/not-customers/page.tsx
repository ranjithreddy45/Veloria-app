import type { Metadata } from "next";
import { PhoneOff } from "lucide-react";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { getNotCustomers } from "@/actions/caller-type.actions";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { ListBody, ListCard } from "@/components/ui/list-card";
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
        description="Callers marked as a vendor, staff or other. Their calls are still logged, but they never become a lead and get no automatic message."
      />
      {!result.success ? (
        <ListCard>
          <ListBody>
            <p className="py-12 text-center text-body text-muted-foreground">{result.error}</p>
          </ListBody>
        </ListCard>
      ) : result.data.length === 0 ? (
        <ListCard>
          <ListBody>
            <EmptyState
              icon={<PhoneOff />}
              title="Nobody here yet"
              description="On a lead that came from a call, answer “Who was this call?” with Vendor, Staff or Other and the caller is listed here."
            />
          </ListBody>
        </ListCard>
      ) : (
        <NotCustomersList rows={result.data} canUndo={canUndo} />
      )}
    </div>
  );
}
