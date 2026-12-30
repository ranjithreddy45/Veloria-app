import type { ReactNode } from "react";
import { SprintTabs } from "@/components/crm/sprint/sprint-tabs";

// The six tabs sit above every Sales sprint page. Each page checks the visitor
// and the switch itself (requireSprint): a layout is not re-run between tabs.
export default function SalesSprintLayout({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-5 sm:space-y-6">
      <SprintTabs />
      {children}
    </div>
  );
}
