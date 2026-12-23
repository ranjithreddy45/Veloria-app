"use client";

import * as React from "react";
import { leavesPage } from "@/lib/leaving-click";

/**
 * For a search box that waits a moment before it changes the page's address.
 * Clicking a link stops the wait. Without this the late change replaced the
 * page that was opening, and the click seemed to do nothing.
 */
export function useCancelTimerOnLeave(timer: React.RefObject<number | undefined>) {
  React.useEffect(() => {
    function onClick(e: MouseEvent) {
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!a) return;
      const { button, ctrlKey, metaKey, shiftKey, altKey } = e;
      if (leavesPage({ href: a.href, target: a.target, download: a.hasAttribute("download"), button, ctrlKey, metaKey, shiftKey, altKey }, window.location.href)) {
        window.clearTimeout(timer.current);
      }
    }
    // Capture: before the link's own handler starts opening the page.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [timer]);
}
