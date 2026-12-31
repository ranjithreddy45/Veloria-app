import { redirect } from "next/navigation";

import { auth } from "@/../auth";
import { bdCrmClosedTo } from "@/lib/acq/rbac";

// BD CRM for admins only (BD_CRM_ADMINS_ONLY, src/config/feature-flags.ts).
// The route guard (middleware.ts) already turns everyone else away; this is
// the second lock, on the pages themselves. A signed-out visitor is left to
// the sign-in redirect.
export default async function BdCrmLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (session?.user && bdCrmClosedTo(session.user.role)) redirect("/not-authorized");
  return children;
}
