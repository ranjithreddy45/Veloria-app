"use client";

// ============================================================
// Address-bar filter memory.
// ------------------------------------------------------------
// Lists such as Leads keep their filters in the address (?status=NEW&…), so
// the server re-queries with them. That address is lost the moment someone
// clicks "Leads" in the menu or a "Back to leads" link: those point at the
// bare page. This puts the person's last filters back, for the pages and
// keys listed in url-pages.ts, until they clear them.
//
// How "cleared by hand" is told apart from "came back to the page":
//  - the address changes while you are ON the list  → that is you changing or
//    clearing filters, so it is saved as the new state (empty = forget);
//  - you ARRIVE on the bare list from another page  → the saved filters are
//    put back.
// A link that carries its own filters (a dashboard tile that opens "overdue
// follow-ups") is never overridden; it becomes the new saved state.
//
// Two mechanisms, on purpose:
//  1. A click on a plain link to a listed page is redirected to the filtered
//     address BEFORE navigating, so the unfiltered list is never fetched or
//     shown.
//  2. Anything that does not go through a link (a redirect after saving, a
//     typed address, a bookmark, a full reload) is caught on arrival and the
//     address is replaced.
// ============================================================

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useViewMemoryUser } from "@/components/view-memory/view-memory-provider";
import { readViewMemoryEntry, viewMemoryKey, writeViewMemory } from "@/lib/view-memory/store";
import { allFilterKeys, namesAnyFilter, pickFilterQuery, restoredUrl, urlFilterPage } from "@/lib/view-memory/url-pages";

const URL_SLOT = "url";

/**
 * The same address with the person's remembered filters added, or null when
 * the address is not a bare visit to a listed page or nothing is remembered.
 */
export function rememberedListHref(userId: string | null, href: string): string | null {
  if (!userId || typeof window === "undefined") return null;
  let url: URL;
  try {
    url = new URL(href, window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  const page = urlFilterPage(url.pathname);
  if (!page) return null;
  const saved = readViewMemoryEntry(userId, viewMemoryKey(page.path, URL_SLOT));
  if (!saved) return null;
  return restoredUrl(url.pathname, url.searchParams, saved.value, url.hash, saved.savedAt);
}

/**
 * For code that navigates with router.push instead of a link (the header's
 * Back arrow): returns the address to push, filters included.
 */
export function useRememberedListHref(): (href: string) => string {
  const userId = useViewMemoryUser();
  return React.useCallback((href: string) => rememberedListHref(userId, href) ?? href, [userId]);
}

export function UrlFilterMemory() {
  return (
    <React.Suspense fallback={null}>
      <UrlFilterMemoryInner />
    </React.Suspense>
  );
}

function UrlFilterMemoryInner() {
  const userId = useViewMemoryUser();
  const router = useRouter();
  const pathname = usePathname() ?? "/";
  const search = useSearchParams()?.toString() ?? "";
  const previousPath = React.useRef<string | null>(null);

  // ---- 2. On arrival / on change -------------------------------------
  React.useEffect(() => {
    const arrived = previousPath.current !== pathname;
    previousPath.current = pathname;
    if (!userId) return;
    const page = urlFilterPage(pathname);
    if (!page) return;
    const key = viewMemoryKey(page.path, URL_SLOT);
    const current = pickFilterQuery(search, allFilterKeys(page));
    // Only a truly bare arrival gets the saved filters back. "?q=" (an emptied
    // search box, submitted) names the filter, so it is a clear: it falls
    // through and the saved value is forgotten.
    if (arrived && !namesAnyFilter(search, allFilterKeys(page))) {
      const saved = readViewMemoryEntry(userId, key);
      const target = saved ? restoredUrl(pathname, search, saved.value, window.location.hash, saved.savedAt) : null;
      if (target) router.replace(target, { scroll: false });
      return;
    }
    // On the page: the address IS the person's choice. Empty means cleared.
    writeViewMemory(userId, key, current || undefined);
  }, [pathname, search, userId, router]);

  // ---- 1. Plain link clicks ---------------------------------------------
  React.useEffect(() => {
    if (!userId) return;
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target as Element | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if ((anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")) return;
      // A link inside a menu (the collapsed sidebar's fly-out) closes its menu
      // from its own click handler, which is skipped once a click is marked
      // handled. Leave those alone; the arrival step puts the filters back.
      if (anchor.closest('[role="menu"]')) return;
      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      const page = urlFilterPage(url.pathname);
      if (!page) return;
      // A bare link to the list you are already on means "show me everything".
      const here = (window.location.pathname.replace(/\/+$/, "") || "/") === page.path;
      if (here) return;
      const destination = rememberedListHref(userId, url.pathname + url.search + url.hash);
      if (!destination) return;
      // Next's <Link> skips its own navigation when the click is already
      // handled, so this goes straight to the filtered list.
      event.preventDefault();
      router.push(destination);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [userId, router]);

  return null;
}
