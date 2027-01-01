"use client";

// ============================================================
// TitleDot: the small gold full stop after a page title ("Leads.").
// ------------------------------------------------------------
// The owner's Leads and Dashboard pages end their title with it. It belongs to
// landing and list pages only: a record page ("Sai Varma"), a form ("New
// lead") or an import screen does not take one.
//
// A small client island, so PageHeader can stay a server component: only this
// span reads the URL. The server renders it from the same path the browser
// then reads, so it is in the first paint and never appears late.
//
// No dot when:
//   - a part of the path is a record id (a cuid such as "cmyag6qpy000t0eki…",
//     a number, or a uuid);
//   - the path ends in /new, /edit or /import;
//   - the page is outside the staff app (the customer, vendor and venue-owner
//     portals keep their plain titles);
//   - the title already ends in punctuation ("Good morning, Asha!").
// ============================================================

import { usePathname } from "next/navigation";
import { LOOK_GOLD } from "@/lib/ui/workspace-look";

/** A long run of lowercase letters and digits with both in it: a cuid ("c" + 24) or a cuid2. */
const CUID = /^(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{20,}$/;
const NUMBER = /^\d+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Screens where one record is being made, changed or brought in. */
const TASK_ENDINGS = new Set(["new", "edit", "import"]);
/** The portals people outside the company sign in to. */
const OUTSIDE_PREFIXES = ["/portal", "/vendor-portal", "/venue-portal"];
/** A title that already ends a sentence, or ends in a mark a full stop cannot follow. */
const ENDS_IN_PUNCTUATION = /[.!?…:;,)\]]$/;

/** True when a path segment is a record id rather than a word. */
export function isRecordId(segment: string): boolean {
  return CUID.test(segment) || NUMBER.test(segment) || UUID.test(segment);
}

/** True for a landing or list page of the staff app: the pages whose title takes the gold full stop. */
export function isLandingPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const path = pathname.split(/[?#]/)[0];
  if (OUTSIDE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) return false;
  const segments = path.split("/").filter(Boolean);
  if (segments.some(isRecordId)) return false;
  const last = segments[segments.length - 1];
  return !(last && TASK_ENDINGS.has(last));
}

/** Whether this title, on this path, ends in the gold full stop. */
export function titleTakesDot(title: string, pathname: string | null | undefined): boolean {
  const text = title.trim();
  if (!text || ENDS_IN_PUNCTUATION.test(text)) return false;
  return isLandingPath(pathname);
}

export function TitleDot({ title }: { title: string }) {
  const pathname = usePathname();
  if (!titleTakesDot(title, pathname)) return null;
  return (
    <span aria-hidden data-slot="title-dot" className={LOOK_GOLD}>
      .
    </span>
  );
}
