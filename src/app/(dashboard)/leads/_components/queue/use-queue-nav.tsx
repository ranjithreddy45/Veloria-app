"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

type Change = Record<string, string | null>;

interface QueueNav {
  /** The address last asked for, so a tapped filter shows as on at once. */
  sp: URLSearchParams;
  /** The same, read at the moment of the call (for timers and late answers). */
  current: () => URLSearchParams;
  go: (next: Change, how?: "push" | "replace") => void;
  pending: boolean;
}

const QueueNavContext = React.createContext<QueueNav | null>(null);

/**
 * One owner for the Leads page's address. Every filter builds on the last
 * address asked for, not the last one loaded, so two quick taps both count.
 */
export function QueueNavProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const loaded = useSearchParams().toString();
  const [pending, startTransition] = React.useTransition();
  const [shown, setShown] = React.useOptimistic(loaded);
  const latest = React.useRef(loaded);
  React.useEffect(() => {
    if (!pending) latest.current = loaded;
  }, [loaded, pending]);

  const go = React.useCallback(
    (next: Change, how: "push" | "replace" = "push") => {
      const params = new URLSearchParams(latest.current);
      // Page 7 of a different list means nothing, so any other change goes back to page 1.
      if (!("page" in next)) params.delete("page");
      for (const [k, v] of Object.entries(next)) {
        if (v === null || v === "") params.delete(k);
        else params.set(k, v);
      }
      const query = params.toString();
      latest.current = query;
      startTransition(() => {
        setShown(query);
        router[how](query ? `${pathname}?${query}` : pathname, { scroll: false });
      });
    },
    [pathname, router, setShown],
  );
  const current = React.useCallback(() => new URLSearchParams(latest.current), []);
  const value = React.useMemo(() => ({ sp: new URLSearchParams(shown), current, go, pending }), [shown, current, go, pending]);
  return <QueueNavContext.Provider value={value}>{children}</QueueNavContext.Provider>;
}

export function useQueueNav(): QueueNav {
  const nav = React.useContext(QueueNavContext);
  if (!nav) throw new Error("useQueueNav needs a QueueNavProvider");
  return nav;
}
