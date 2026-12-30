import "server-only";
import { redirect } from "next/navigation";
import { auth } from "@/../auth";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { isVenueScopedRole } from "@/lib/roles";

/**
 * Every Sales sprint page starts here: a signed-in team member, with the
 * `sales_sprint` switch on. Otherwise the visitor is sent away.
 */
export async function requireSprint() {
  const session = await auth();
  const user = session?.user;
  if (!user?.id) redirect("/sign-in");
  if (isVenueScopedRole(user.role)) redirect("/dashboard");
  if (!(await isHrOpsFlagOn("sales_sprint"))) redirect("/sales/dashboard");
  return { session: session!, user: { id: user.id, name: user.name ?? "", role: user.role ?? "" } };
}

/** "30 December", India time. */
export const sprintDate = (now: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long" }).format(now);
