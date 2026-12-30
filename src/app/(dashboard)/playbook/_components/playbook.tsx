"use client";

import { useSyncExternalStore } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PlaybookApp } from "./playbook-app";

const never = () => () => {};

/**
 * The map measures the page and opens the step named in the address
 * (/playbook#sales/7), so it starts in the browser. The server sends the
 * heading and a placeholder of the same height.
 */
export function Playbook() {
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  if (inBrowser) return <PlaybookApp />;
  return (
    <div className="space-y-6" aria-busy="true">
      <h1 className="text-3xl font-semibold tracking-tight">Playbook</h1>
      <Skeleton className="h-[62vh] w-full rounded-[22px]" />
    </div>
  );
}
