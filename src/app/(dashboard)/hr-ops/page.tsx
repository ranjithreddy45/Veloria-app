import { redirect } from "next/navigation";

// HR-ops lands on its task list (spec 3). Dashboards arrive in Phase 6.
export default function HrOpsIndex() {
  redirect("/hr-ops/tasks");
}
