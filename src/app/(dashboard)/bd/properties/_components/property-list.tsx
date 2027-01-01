"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Building2, ChevronRight, SearchX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ListBody, ListCard, ListSearch, ListToolbar } from "@/components/ui/list-card";
import { cn } from "@/lib/utils";
import {
  LOOK_BUTTON_MAIN,
  LOOK_CARD,
  LOOK_CARD_PAD,
  LOOK_CARD_TITLE,
  LOOK_ROW_NAME,
  LOOK_ROW_SUB,
} from "@/lib/ui/workspace-look";

// ============================================================
// Types — matches getAcqProperties() serialized shape
// ============================================================

export interface PropertyListItem {
  id: string;
  propertyName: string;
  propertyType: string;
  city: string | null;
  locality: string | null;
  status: string;
  // Seating, as saved on the property (already part of the list's rows).
  seatingTheatre?: number | null;
  seatingFloating?: number | null;
  propertyManagerId: string | null;
  propertyManager?: { id: string; name: string | null } | null;
  // Originating deal (for row context) + a cover photo pulled from the deal's
  // PHOTO attachments.
  deal?: { id: string; attachments?: { url: string }[] } | null;
  onboardingProject?: {
    status: "OPEN" | "COMPLETED";
    _count?: { tasks: number };
    tasks: { done: boolean }[];
  } | null;
}

interface PropertyListProps {
  properties: PropertyListItem[];
  /** The status tabs (links with counts), drawn by the page at the top of the card. */
  tabs?: React.ReactNode;
  /** A ?status= filter is narrowing the list: the empty state says so. */
  filtered?: boolean;
}

// ============================================================
// Status badge — the design's pastel families
// ============================================================

const STATUS_TONE: Record<string, "gold" | "teal" | "blue" | "grey" | "red"> = {
  ONBOARDING: "gold",
  AVAILABLE: "teal",
  ACTIVE: "blue",
  PAUSED: "grey",
  OFF_BOARDED: "red",
};

const STATUS_LABEL: Record<string, string> = {
  ONBOARDING: "Onboarding",
  AVAILABLE: "Available",
  ACTIVE: "Active",
  PAUSED: "Paused",
  OFF_BOARDED: "Off-boarded",
};

export function PropertyStatusPill({ status }: { status: string }) {
  return (
    <Badge variant={STATUS_TONE[status] ?? "grey"} dot>
      {STATUS_LABEL[status] ?? status}
    </Badge>
  );
}

// Compute "X/Y" onboarding progress defensively from the tasks array.
function onboardingProgress(
  project: PropertyListItem["onboardingProject"]
): { done: number; total: number } {
  const tasks = Array.isArray(project?.tasks) ? project!.tasks : [];
  const total = Number(project?._count?.tasks ?? tasks.length) || tasks.length;
  const done = tasks.reduce((acc, t) => acc + (t.done ? 1 : 0), 0);
  return { done, total };
}

function formatType(type: string): string {
  return type
    .split("_")
    .map((w) => (w.length > 0 ? w[0] + w.slice(1).toLowerCase() : w))
    .join(" ");
}

const placeOf = (p: PropertyListItem) => [p.locality, p.city].filter(Boolean).join(", ");
const seatsOf = (p: PropertyListItem) =>
  typeof p.seatingTheatre === "number" && p.seatingTheatre > 0
    ? `${p.seatingTheatre.toLocaleString("en-IN")} seats`
    : null;
const coverOf = (p: PropertyListItem) => p.deal?.attachments?.[0]?.url ?? null;

// From this width the page has two columns: the list, and the chosen property
// beside it. Below it a row opens the property straight away.
const TWO_COLUMNS = "(min-width: 1280px)";

// ============================================================
// PropertyList — one list card (status tabs, search, rows) and, on a wide
// screen, the chosen property beside it: photo, status, onboarding progress
// and the button that opens it.
// ============================================================

export function PropertyList({ properties, tabs, filtered = false }: PropertyListProps) {
  const [query, setQuery] = React.useState("");
  const [chosenId, setChosenId] = React.useState<string | null>(null);

  const q = query.trim().toLowerCase();
  const rows = q
    ? properties.filter((p) =>
        [p.propertyName, p.city, p.locality, formatType(p.propertyType), p.propertyManager?.name, STATUS_LABEL[p.status]]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(q),
      )
    : properties;
  const chosen = rows.find((p) => p.id === chosenId) ?? rows[0] ?? null;

  // On a wide screen a click chooses the row (the panel shows it); the chevron
  // and the panel's button open the property. A new-tab click is left alone.
  const choose = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (window.matchMedia(TWO_COLUMNS).matches) {
      e.preventDefault();
      setChosenId(id);
    }
  };

  return (
    <div
      className={cn(
        "grid min-w-0 items-start gap-4 xl:gap-[22px]",
        // Two columns only while there is a property to show beside the list.
        chosen && "xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.6fr)]",
      )}
    >
      <ListCard>
        {tabs}
        <ListToolbar
          end={
            properties.length > 0 ? (
              <span className="text-[12.5px] tabular-nums text-muted-foreground">
                {rows.length.toLocaleString("en-IN")} {rows.length === 1 ? "property" : "properties"}
              </span>
            ) : undefined
          }
        >
          <ListSearch
            placeholder="Search properties"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </ListToolbar>
        <ListBody>
          {rows.length === 0 ? (
            q ? (
              <EmptyState
                icon={<SearchX />}
                title="No property matches"
                description={`Nothing found for "${query.trim()}". Check the spelling or clear the search.`}
                action={
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="text-[13px] font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    Clear search
                  </button>
                }
              />
            ) : filtered ? (
              <EmptyState
                icon={<Building2 />}
                title="No properties with this status"
                description="Choose All to see every acquired property."
              />
            ) : (
              <EmptyState
                icon={<Building2 />}
                title="No properties yet"
                description="Acquired venues appear here once a deal is won and onboarding begins."
                action={
                  <Link
                    href="/bd/deals"
                    className="inline-flex min-h-10 items-center gap-1.5 text-[13px] font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    Open the deal board <ArrowRight className="size-4" aria-hidden />
                  </Link>
                }
              />
            )
          ) : (
            <ul>
              {rows.map((p) => {
                const { done, total } = onboardingProgress(p.onboardingProject);
                const sub = [formatType(p.propertyType), placeOf(p), seatsOf(p)].filter(Boolean).join(" · ");
                const cover = coverOf(p);
                const on = chosen?.id === p.id;
                return (
                  <li
                    key={p.id}
                    className={cn(
                      "flex min-w-0 items-center border-t border-[color:var(--look-rule,var(--border))] transition-colors first:border-t-0 hover:bg-[color:var(--look-hover,transparent)]",
                      on && "xl:bg-accent xl:hover:bg-accent",
                    )}
                  >
                    <Link
                      href={`/bd/properties/${p.id}`}
                      onClick={(e) => choose(e, p.id)}
                      aria-current={on ? "true" : undefined}
                      className="tap-exempt flex min-w-0 flex-1 items-center gap-3 py-3.5 pl-[15px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 sm:pl-[22px]"
                    >
                      {cover ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={cover}
                          alt=""
                          loading="lazy"
                          className="h-[38px] w-[46px] shrink-0 rounded-[8px] border border-border/60 object-cover"
                        />
                      ) : (
                        <span
                          aria-hidden
                          className="grid h-[38px] w-[46px] shrink-0 place-items-center rounded-[8px] bg-muted text-muted-foreground"
                        >
                          <Building2 className="size-[17px]" />
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className={cn(LOOK_ROW_NAME, "truncate")}>{p.propertyName}</span>
                        <span className={cn(LOOK_ROW_SUB, "truncate")}>{sub}</span>
                        {/* On a phone the manager and the task count sit on a third line (their own column from md). */}
                        <span className={cn(LOOK_ROW_SUB, "truncate tabular-nums md:hidden")}>
                          {p.propertyManager?.name ?? "Unassigned"} · {done}/{total} tasks
                        </span>
                      </span>
                      <span className="hidden min-w-0 max-w-[170px] shrink-0 text-right md:block">
                        <span className="block truncate text-[13px] text-[color:var(--look-cell,inherit)]">
                          {p.propertyManager?.name ?? "Unassigned"}
                        </span>
                        <span className="mt-[3px] block text-[12px] tabular-nums text-muted-foreground">
                          {done}/{total} tasks
                        </span>
                      </span>
                      <span className="shrink-0">
                        <PropertyStatusPill status={p.status} />
                      </span>
                    </Link>
                    <Link
                      href={`/bd/properties/${p.id}`}
                      aria-label={`Open ${p.propertyName}`}
                      title={`Open ${p.propertyName}`}
                      className="tap-exempt grid min-h-11 w-11 shrink-0 place-items-center self-stretch text-[#8d8288] outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 dark:text-muted-foreground sm:w-[52px]"
                    >
                      <ChevronRight className="size-4" aria-hidden />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </ListBody>
      </ListCard>

      {/* The chosen property, beside the list on a wide screen. */}
      {chosen && <ChosenProperty property={chosen} />}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-[color:var(--look-rule,var(--border))] py-3 first:border-t-0">
      <dt className="shrink-0 text-[13px] text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right text-[13.5px] font-[620] text-foreground">{children}</dd>
    </div>
  );
}

function ChosenProperty({ property: p }: { property: PropertyListItem }) {
  const { done, total } = onboardingProgress(p.onboardingProject);
  const cover = coverOf(p);
  const place = placeOf(p);
  const seats = seatsOf(p);
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const left = total - done;
  return (
    <aside
      aria-label={`${p.propertyName}: summary`}
      className={cn(LOOK_CARD, "hidden min-w-0 overflow-hidden xl:sticky xl:top-4 xl:block")}
    >
      <div className="relative flex h-[164px] items-end bg-[linear-gradient(105deg,#341124,#4a172e_45%,#5a1d36)]">
        {cover && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={cover} alt="" className="absolute inset-0 size-full object-cover" />
            <span aria-hidden className="absolute inset-0 bg-[linear-gradient(to_top,#2a0f1cd9,#2a0f1c59_55%,#2a0f1c1a)]" />
          </>
        )}
        <div className="relative min-w-0 px-[22px] pb-4 text-white">
          <p className="truncate font-serif text-[27px] font-[520] leading-[1.15] tracking-[-0.035em]">{p.propertyName}</p>
          <p className="mt-0.5 text-[13px] text-white/85">{STATUS_LABEL[p.status] ?? p.status}</p>
        </div>
      </div>

      <div className={LOOK_CARD_PAD}>
        <h2 className={LOOK_CARD_TITLE}>Onboarding</h2>
        {total > 0 ? (
          <>
            <p className="mt-1.5 text-[13px] leading-snug text-muted-foreground">
              {left === 0
                ? `All ${total} tasks are done.`
                : `${done} of ${total} tasks done. ${left} left before it can be released to Sales.`}
            </p>
            <div
              role="progressbar"
              aria-label="Onboarding tasks done"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={done}
              className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
            </div>
          </>
        ) : (
          <p className="mt-1.5 text-[13px] leading-snug text-muted-foreground">No onboarding tasks for this property.</p>
        )}

        <dl className="mt-4">
          <Fact label="Type">{formatType(p.propertyType)}</Fact>
          {place && <Fact label="Place">{place}</Fact>}
          {seats && <Fact label="Seating">{seats}</Fact>}
          <Fact label="Property manager">{p.propertyManager?.name ?? "Unassigned"}</Fact>
        </dl>

        <Link href={`/bd/properties/${p.id}`} className={cn(LOOK_BUTTON_MAIN, "mt-4")}>
          Open property <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
    </aside>
  );
}
