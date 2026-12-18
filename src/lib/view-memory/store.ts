// ============================================================
// View memory — "keep my filters until I clear them".
// ------------------------------------------------------------
// Staff set a filter on a list, open a record, come back, and the filter was
// gone, every time. This is the one place that remembers a page's filters
// (and search text, sort, rows-per-page) so each list picks up where the
// person left it, until they clear it themselves.
//
// It lives in the browser's localStorage, one small JSON blob per signed-in
// user, so two people sharing a computer never see each other's filters and
// nothing is written to the database. Every function here is safe to call
// when storage is missing, full, blocked or holds something unreadable: the
// list then simply behaves as it did before (no memory), never an error.
// ============================================================

/** Bump the version to drop everything saved under an older shape. */
export const VIEW_MEMORY_PREFIX = "vg:view-memory:v1:";

/** Oldest entries are dropped past this, so the blob cannot grow without end. */
export const VIEW_MEMORY_MAX_ENTRIES = 300;

interface Entry {
  /** The remembered value. */
  v: unknown;
  /** When it was last written (ms), used only to drop the oldest. */
  t: number;
}

type Blob = Record<string, Entry>;

/** The slice of Storage this needs; lets tests pass a plain object. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function browserStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage ?? null;
  } catch {
    // Safari private mode and locked-down browsers throw on access.
    return null;
  }
}

function readBlob(storage: StorageLike, userId: string): Blob {
  try {
    const raw = storage.getItem(VIEW_MEMORY_PREFIX + userId);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Blob;
  } catch {
    return {};
  }
}

function writeBlob(storage: StorageLike, userId: string, blob: Blob): void {
  try {
    const keys = Object.keys(blob);
    if (keys.length === 0) {
      storage.removeItem(VIEW_MEMORY_PREFIX + userId);
      return;
    }
    if (keys.length > VIEW_MEMORY_MAX_ENTRIES) {
      keys
        .sort((a, b) => (blob[a]?.t ?? 0) - (blob[b]?.t ?? 0))
        .slice(0, keys.length - VIEW_MEMORY_MAX_ENTRIES)
        .forEach((k) => delete blob[k]);
    }
    storage.setItem(VIEW_MEMORY_PREFIX + userId, JSON.stringify(blob));
  } catch {
    // Quota exceeded or storage blocked: the filter just is not remembered.
  }
}

/** The remembered value for a key, or undefined when there is none. */
export function readViewMemory(
  userId: string | null | undefined,
  key: string,
  storage: StorageLike | null = browserStorage()
): unknown {
  if (!userId || !storage) return undefined;
  const entry = readBlob(storage, userId)[key];
  return entry && typeof entry === "object" && "v" in entry ? entry.v : undefined;
}

/** The remembered value with the time it was saved, or undefined. */
export function readViewMemoryEntry(
  userId: string | null | undefined,
  key: string,
  storage: StorageLike | null = browserStorage()
): { value: unknown; savedAt: number } | undefined {
  if (!userId || !storage) return undefined;
  const entry = readBlob(storage, userId)[key];
  if (!entry || typeof entry !== "object" || !("v" in entry)) return undefined;
  return { value: entry.v, savedAt: typeof entry.t === "number" ? entry.t : 0 };
}

/**
 * Was this saved earlier today (the person's own calendar day)?
 *
 * Dates and periods are remembered for the day only. A status or venue filter
 * means the same thing next week; "created today" or "this month's payroll"
 * does not, and a list silently stuck on last week's dates hides new work.
 */
export function savedToday(savedAt: number, now: number = Date.now()): boolean {
  if (!savedAt) return false;
  const a = new Date(savedAt);
  const b = new Date(now);
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Remember a value. Passing undefined forgets the key. */
export function writeViewMemory(
  userId: string | null | undefined,
  key: string,
  value: unknown,
  storage: StorageLike | null = browserStorage(),
  now: number = Date.now()
): void {
  if (!userId || !storage) return;
  const blob = readBlob(storage, userId);
  if (value === undefined) {
    if (!(key in blob)) return;
    delete blob[key];
  } else {
    blob[key] = { v: value, t: now };
  }
  writeBlob(storage, userId, blob);
}

// ------------------------------------------------------------
// Keys
// ------------------------------------------------------------

/** cuid / cuid2, UUID, long numeric or long hex: a record id, not a page name. */
const ID_SEGMENT = /^(c[a-z0-9]{20,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4,}|[0-9a-f]{24,})$/i;

function normalise(pathname: string): string {
  const clean = (pathname || "/").split("?")[0].split("#")[0].replace(/\/+$/, "");
  return clean || "/";
}

/**
 * True when the path is one record's page (/leads/cmabc…): what is typed in a
 * table there belongs to that record, and remembering it per record would
 * fill storage with one entry for every record anyone ever opened.
 */
export function isRecordPath(pathname: string): boolean {
  return normalise(pathname)
    .split("/")
    .some((segment) => ID_SEGMENT.test(segment));
}

/** The storage key for one remembered thing on one page. */
export function viewMemoryKey(pathname: string, name: string): string {
  return `${normalise(pathname)}#${name}`;
}

/**
 * Structural equality for the plain JSON values kept here. Used to treat
 * "back at the default" as "nothing to remember", so a cleared filter leaves
 * no entry behind.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}
