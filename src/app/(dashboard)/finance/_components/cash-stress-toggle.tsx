"use client";

// ============================================================
// StressToggle: the "Expected | 2-week delay" switch beside the Cash Flow
// title (owner's design, 1 Jan 2027). "2-week delay" pushes ?stress=1 into
// the URL (the server action re-derives the forecast with every expected
// collection two weeks later); "Expected" takes it away.
// ============================================================

import * as React from "react";
import { useRouter, usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { LOOK_SWITCH, LOOK_SWITCH_ITEM, LOOK_SWITCH_ON } from "@/lib/ui/workspace-look";

export function StressToggle({ stress }: { stress: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = React.useTransition();

  function choose(next: boolean) {
    if (next === stress) return;
    const url = next ? `${pathname}?stress=1` : pathname;
    startTransition(() => router.push(url, { scroll: false }));
  }

  return (
    <div role="group" aria-label="Forecast: expected, or a stress test with collections two weeks late" className={cn(LOOK_SWITCH, pending && "opacity-70")}>
      <button type="button" aria-pressed={!stress} disabled={pending} onClick={() => choose(false)} className={cn(LOOK_SWITCH_ITEM, "max-sm:h-10", !stress && LOOK_SWITCH_ON)}>
        Expected
      </button>
      <button
        type="button"
        aria-pressed={stress}
        disabled={pending}
        title="Stress test: every expected collection arrives 2 weeks later"
        onClick={() => choose(true)}
        className={cn(LOOK_SWITCH_ITEM, "max-sm:h-10", stress && LOOK_SWITCH_ON)}
      >
        2-week delay
      </button>
    </div>
  );
}
