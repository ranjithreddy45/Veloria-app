"use client";

// ============================================================
// useRememberedState — useState that survives leaving the page.
// ------------------------------------------------------------
// A drop-in for the `useState` behind a list's filter (search text, status,
// owner, date range, the tab that acts as a filter). The value is kept per
// signed-in user and per page, so the list reopens the way the person left it
// until they clear the filter themselves. Setting it back to its starting
// value forgets it.
//
//   const [status, setStatus] = useRememberedState("status", "ALL");
//
// What it deliberately does NOT do:
//  - remember anything on a single record's page (/leads/<id>): what is typed
//    there belongs to that record;
//  - trust what it reads back: a saved value of the wrong shape, or one the
//    `accept` check turns down (an owner who has since left, a status that no
//    longer exists), is ignored and the starting value is used;
//  - break server rendering: the first render during hydration always uses
//    the starting value, and the saved one is applied straight after.
// ============================================================

import * as React from "react";
import { usePathname } from "next/navigation";
import { useViewMemoryUser } from "@/components/view-memory/view-memory-provider";
import { isRecordPath, readViewMemoryEntry, sameValue, savedToday, viewMemoryKey, writeViewMemory } from "@/lib/view-memory/store";

export interface RememberedStateOptions<T> {
  /**
   * Turn the saved JSON back into a value, or return undefined to ignore it.
   * Needed for anything that is not plain JSON (a Date, a Set, a date range).
   */
  fromStored?: (raw: unknown) => T | undefined;
  /** Turn the value into plain JSON. Needed with `fromStored` for non-JSON values. */
  toStored?: (value: T) => unknown;
  /**
   * Is this restored value still valid here? Use it when the choices can
   * change (people, venues, statuses): a filter on someone who has left must
   * not come back as an empty list with nothing selected.
   */
  accept?: (value: T) => boolean;
  /** Set false to behave exactly like useState (nothing saved or restored). */
  enabled?: boolean;
  /**
   * "today" for anything that is a date or a period (a date range, the month
   * or week being viewed): kept while the person works through the day, back
   * to the starting value the next day. Everything else is kept until cleared.
   */
  keep?: "always" | "today";
}

const noopSubscribe = () => () => {};

/** Same kind of thing as the starting value? Guards against a changed shape. */
function sameShape(saved: unknown, initial: unknown): boolean {
  if (initial === null || initial === undefined) return true;
  if (Array.isArray(initial)) return Array.isArray(saved);
  if (typeof initial === "object") return !!saved && typeof saved === "object" && !Array.isArray(saved);
  return typeof saved === typeof initial;
}

/** Read a saved value back, checked. Pure apart from reading storage. */
function restoreValue<T>(
  userId: string | null,
  key: string,
  startValue: T,
  options: RememberedStateOptions<T>
): T | undefined {
  const entry = readViewMemoryEntry(userId, key);
  if (!entry) return undefined;
  if (options.keep === "today" && !savedToday(entry.savedAt)) return undefined;
  const raw = entry.value;
  try {
    const value = options.fromStored
      ? options.fromStored(raw)
      : sameShape(raw, startValue)
        ? (raw as T)
        : undefined;
    if (value === undefined) return undefined;
    if (options.accept && !options.accept(value)) return undefined;
    return value;
  } catch {
    return undefined;
  }
}

export function useRememberedState<T>(
  name: string,
  initial: T | (() => T),
  options: RememberedStateOptions<T> = {}
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const userId = useViewMemoryUser();
  const pathname = usePathname() ?? "/";
  // False while React is hydrating server HTML, true on every later mount.
  const clientMount = React.useSyncExternalStore(noopSubscribe, () => true, () => false);

  // Fixed at mount: a list does not change page under a mounted component,
  // and a moving key would write one page's filter under another page's name.
  const [fixed] = React.useState(() => ({
    key: viewMemoryKey(pathname, name),
    active: !!userId && options.enabled !== false && !isRecordPath(pathname),
    initial: typeof initial === "function" ? (initial as () => T)() : initial,
  }));
  const { key, active, initial: startValue } = fixed;

  const [state, setState] = React.useState<T>(() => {
    if (clientMount && active) {
      const saved = restoreValue(userId, key, startValue, options);
      if (saved !== undefined) return saved;
    }
    return startValue;
  });

  // The newest options, for the effect below (never read while rendering).
  const latestOptions = React.useRef(options);
  React.useEffect(() => {
    latestOptions.current = options;
  });

  // "pending" = mounted during hydration, saved value not applied yet.
  const phase = React.useRef<"pending" | "ready">(clientMount ? "ready" : "pending");
  const lastWritten = React.useRef<unknown>(undefined);
  const wroteOnce = React.useRef(false);

  React.useEffect(() => {
    if (!active) return;
    if (phase.current === "pending") {
      phase.current = "ready";
      const saved = restoreValue(userId, key, startValue, latestOptions.current);
      if (saved !== undefined && !sameValue(saved, state)) {
        setState(saved);
        return; // the next run, with the restored value, does the bookkeeping
      }
    }
    const { toStored } = latestOptions.current;
    const encode = (value: T): unknown => (toStored ? toStored(value) : value);
    let stored: unknown;
    try {
      // Compared in stored form, so a Date or a Set is judged by its content.
      const current = encode(state);
      stored = sameValue(current, encode(startValue)) ? undefined : current;
    } catch {
      return;
    }
    if (!wroteOnce.current) {
      // Opening a page never writes. In particular a saved value this page
      // could not accept just now (its choices still loading, or the choice
      // gone) is left as it is; it is replaced the moment the filter changes.
      wroteOnce.current = true;
      lastWritten.current = stored;
      return;
    }
    if (sameValue(stored, lastWritten.current)) return;
    lastWritten.current = stored;
    writeViewMemory(userId, key, stored);
  }, [state, active, userId, key, startValue]);

  return [state, setState];
}
