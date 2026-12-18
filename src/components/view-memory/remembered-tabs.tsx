"use client";

// ============================================================
// RememberedTabs — <Tabs> that reopens on the tab the person last chose.
// ------------------------------------------------------------
// For tabs that act as a filter on a list (Pending / Approved / Rejected,
// Mine / Team). A drop-in for an uncontrolled `<Tabs defaultValue="…">`:
// swap the component, keep `defaultValue`, add a `name`. Works from a server
// page, because this file is the client boundary.
//
// The remembered tab is only used when it is one of the `values` given (or,
// when no list is given, any non-empty string): a tab that has since been
// removed or is hidden for this person falls back to `defaultValue`.
// ============================================================

import * as React from "react";
import { Tabs } from "@/components/ui/tabs";
import { useRememberedState } from "@/hooks/use-remembered-state";

type TabsProps = React.ComponentProps<typeof Tabs>;

export function RememberedTabs({
  name,
  defaultValue,
  values,
  onValueChange,
  ...props
}: Omit<TabsProps, "value" | "defaultValue"> & {
  /** Names this set of tabs on its page, e.g. "tab" or "status-tab". */
  name: string;
  defaultValue: string;
  /** The tab values that exist for this viewer. Anything else is ignored. */
  values?: readonly string[];
}) {
  const [value, setValue] = useRememberedState<string>(name, defaultValue, {
    accept: (v) => (values ? values.includes(v) : v !== ""),
  });
  return (
    <Tabs
      {...props}
      value={value}
      onValueChange={(next) => {
        setValue(next);
        onValueChange?.(next);
      }}
    />
  );
}
