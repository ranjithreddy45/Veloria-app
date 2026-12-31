import { redirect } from "next/navigation";
import { UserCheck } from "lucide-react";
import { auth } from "@/../auth";
import { EmptyState } from "@/components/ui/empty-state";
import { leadsSales, salesAccountabilityOn } from "@/lib/sales-ops/access.server";

/** What to show instead of the page, or null when the viewer may see it. */
export async function salesGate() {
  const session = await auth();
  if (!session?.user) redirect("/sign-in");
  if (!(await salesAccountabilityOn())) {
    return <EmptyState icon={<UserCheck className="size-5" />} title="Sales accountability is off" description="It can be turned on in HR-ops settings." />;
  }
  if (!(await leadsSales(session.user))) {
    return <EmptyState icon={<UserCheck className="size-5" />} title="Only the Head of Sales and management see this" description="Your own follow-ups are on the Leads page." />;
  }
  return null;
}
