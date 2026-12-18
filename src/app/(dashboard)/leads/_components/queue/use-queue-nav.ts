"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * Change the Leads page's address. Any change other than turning the page goes
 * back to page 1: page 7 of a different list means nothing.
 */
export function useQueueNav() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, startTransition] = React.useTransition();

  const go = React.useCallback(
    (next: Record<string, string | null>, how: "push" | "replace" = "push") => {
      const params = new URLSearchParams(sp.toString());
      if (!("page" in next)) params.delete("page");
      for (const [k, v] of Object.entries(next)) {
        if (v === null || v === "") params.delete(k);
        else params.set(k, v);
      }
      const query = params.toString();
      startTransition(() => router[how](query ? `${pathname}?${query}` : pathname, { scroll: false }));
    },
    [sp, pathname, router],
  );

  return { sp, go, pending };
}
