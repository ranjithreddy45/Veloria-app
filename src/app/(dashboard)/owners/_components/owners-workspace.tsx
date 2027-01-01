"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, Mail, Pencil, Phone, SearchX } from "lucide-react";
import { HallOwnerStatusPill } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, ListBody, ListCard, ListSearch } from "@/components/ui/list-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, RowTitle, TableRowChevron } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { useRememberedState } from "@/hooks/use-remembered-state";
import {
  LOOK_BUTTON,
  LOOK_COUNT,
  LOOK_COUNT_OFF,
  LOOK_LANE,
  LOOK_LANE_EDGES,
  LOOK_LANE_HEAD,
  LOOK_SWITCH,
  LOOK_SWITCH_ITEM,
  LOOK_SWITCH_ON,
  LOOK_TICKET,
} from "@/lib/ui/workspace-look";

// ============================================================
// Hall owners: the search, the stage filter and the Board | List switch on
// one row, then the board (one column per stage) or the list in one card
// (owner's design, 1 Jan 2027). The view, the stage and the search are
// remembered; both views follow the search and the stage.
// ============================================================

export interface OwnerItem {
  id: string;
  ownerName: string;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  propertyCity: string | null;
  numberOfHalls: number | null;
  totalCapacity: number | null;
  commercialModel: string | null;
  revenueSharePercent: number | string | null;
  minimumMonthlyGuarantee: number | string | null;
  contractStatus: string;
  bdOwner: { id: string; name: string | null } | null;
}

const STAGES: { key: string; label: string }[] = [
  { key: "PROSPECT", label: "Prospect" },
  { key: "CONTACT_MADE", label: "Contact made" },
  { key: "SITE_INSPECTION", label: "Site inspection" },
  { key: "NEGOTIATION", label: "Negotiation" },
  { key: "CONTRACT_DRAFTED", label: "Contract drafted" },
  { key: "SIGNED", label: "Signed" },
  { key: "ONBOARDED", label: "Onboarded" },
  { key: "RENEWAL", label: "Renewal" },
  { key: "CHURNED", label: "Churned" },
];

const MODEL_LABELS: Record<string, string> = {
  REVENUE_SHARE: "Revenue share",
  FIXED_LEASE: "Fixed lease",
  HYBRID: "Hybrid",
  MANAGEMENT_FEE: "Management fee",
};

function commercialText(o: OwnerItem): string | null {
  if (!o.commercialModel) return null;
  const base = MODEL_LABELS[o.commercialModel] ?? o.commercialModel;
  return o.revenueSharePercent != null ? `${base} · ${o.revenueSharePercent}%` : base;
}

function propertyText(o: OwnerItem): string | null {
  const halls = o.numberOfHalls != null ? `${o.numberOfHalls} ${o.numberOfHalls === 1 ? "hall" : "halls"}` : null;
  return [o.propertyCity, halls].filter(Boolean).join(" · ") || null;
}

// ---- Email, call, edit: the three small links at the end of a list row ----------

// 32px box with a tap area 4px larger each way (40px on a phone).
const ROW_ACTION =
  "tap-exempt relative inline-grid size-8 shrink-0 place-items-center rounded-[8px] text-[#8d8288] outline-none transition-colors before:absolute before:-inset-1 hover:bg-accent hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/60 dark:text-muted-foreground";

function RowActions({ owner }: { owner: OwnerItem }) {
  return (
    <div className="flex items-center justify-end gap-2">
      {owner.email && (
        <a href={`mailto:${owner.email}`} className={ROW_ACTION} aria-label={`Email ${owner.email}`} title={`Email ${owner.email}`}>
          <Mail className="size-4" aria-hidden />
        </a>
      )}
      {owner.phone && (
        <a href={`tel:${owner.phone}`} className={ROW_ACTION} aria-label={`Call ${owner.phone}`} title={`Call ${owner.phone}`}>
          <Phone className="size-4" aria-hidden />
        </a>
      )}
      <Link href={`/owners/${owner.id}/edit`} className={ROW_ACTION} aria-label={`Edit ${owner.ownerName}`} title="Edit">
        <Pencil className="size-4" aria-hidden />
      </Link>
    </div>
  );
}

// ---- The workspace ------------------------------------------------------------

export function OwnersWorkspace({ owners, summary }: { owners: OwnerItem[]; summary?: React.ReactNode }) {
  const [view, setView] = useRememberedState<"list" | "board">("owners-workspace:view", "board", {
    accept: (v) => v === "list" || v === "board",
  });
  const [stage, setStage] = useRememberedState<string>("owners-workspace:stage", "ALL", {
    accept: (v) => v === "ALL" || STAGES.some((s) => s.key === v),
  });
  const [query, setQuery] = useRememberedState("owners-workspace:query", "");

  const counts = React.useMemo(() => {
    const c: Record<string, number> = { ALL: owners.length };
    for (const o of owners) c[o.contractStatus] = (c[o.contractStatus] ?? 0) + 1;
    return c;
  }, [owners]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return owners.filter((o) => {
      if (stage !== "ALL" && o.contractStatus !== stage) return false;
      if (!q) return true;
      return (
        o.ownerName.toLowerCase().includes(q) ||
        (o.companyName ?? "").toLowerCase().includes(q) ||
        (o.propertyCity ?? "").toLowerCase().includes(q)
      );
    });
  }, [owners, stage, query]);

  const narrowed = stage !== "ALL" || query.trim().length > 0;
  const clear = () => {
    setStage("ALL");
    setQuery("");
  };
  const lanes = stage === "ALL" ? STAGES : STAGES.filter((s) => s.key === stage);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* Search, stage, view */}
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-[11px]">
        <ListSearch
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search owners, companies, cities"
          aria-label="Search hall owners"
          className="md:max-w-[280px]"
        />
        <div className="relative min-w-0 max-sm:flex-1">
          <select
            aria-label="Stage"
            value={stage}
            onChange={(e) => setStage(e.target.value)}
            className="h-10 w-full min-w-[150px] appearance-none rounded-[9px] border border-input bg-card pl-3 pr-9 text-base text-foreground outline-none transition-colors hover:border-primary/35 focus-visible:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-primary/10 md:h-[38px] md:text-[13.3px]"
          >
            <option value="ALL">All stages ({counts.ALL ?? 0})</option>
            {STAGES.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label} ({counts[s.key] ?? 0})
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-[14px] -translate-y-1/2 text-muted-foreground" aria-hidden />
        </div>
        <div role="group" aria-label="Owner view" className={cn(LOOK_SWITCH, "shrink-0 md:order-last md:ml-auto")}>
          {(
            [
              { key: "board", label: "Board" },
              { key: "list", label: "List" },
            ] as const
          ).map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => setView(key)}
              className={cn(LOOK_SWITCH_ITEM, view === key && LOOK_SWITCH_ON)}
            >
              {label}
            </button>
          ))}
        </div>
        {summary != null && <div className="min-w-0 text-[12.5px] leading-snug text-muted-foreground max-md:w-full">{summary}</div>}
      </div>

      {filtered.length === 0 ? (
        <ListCard>
          <EmptyState
            icon={<SearchX />}
            title="No owners match"
            description="Try another name, company or city, or show every stage."
            action={
              narrowed ? (
                <button type="button" onClick={clear} className={LOOK_BUTTON}>
                  Clear search and stage
                </button>
              ) : undefined
            }
          />
        </ListCard>
      ) : view === "board" ? (
        <div className="grid min-w-0 grid-cols-1 gap-[10px] sm:grid-cols-2 sm:gap-[14px] xl:grid-cols-4">
          {lanes.map((col) => {
            const items = filtered.filter((o) => o.contractStatus === col.key);
            // The colour follows the stage, not its place in a narrowed board.
            const edge = LOOK_LANE_EDGES[STAGES.findIndex((s) => s.key === col.key) % LOOK_LANE_EDGES.length];
            return (
              <section key={col.key} aria-label={col.label} className={cn(LOOK_LANE, "w-auto min-w-0 max-sm:min-h-0", edge)}>
                <h3 className={LOOK_LANE_HEAD}>
                  {col.label}
                  <span className={cn(LOOK_COUNT, LOOK_COUNT_OFF)}>{items.length}</span>
                </h3>
                {items.length === 0 && <p className="px-[3px] pb-1 text-[13px] text-muted-foreground">No owners</p>}
                {items.map((o) => {
                  const facts = [commercialText(o), propertyText(o)].filter(Boolean);
                  const bd = o.bdOwner?.name ?? null;
                  return (
                    <Link key={o.id} href={`/owners/${o.id}`} className={LOOK_TICKET}>
                      {o.companyName && <span className="text-[12px] font-[480] text-[#8a5368] dark:text-primary">{o.companyName}</span>}
                      <strong className="text-[15px] font-[650] leading-snug tracking-[-0.02em] text-foreground">{o.ownerName}</strong>
                      {facts.length > 0 && <span className="text-[12px] text-muted-foreground">{facts.join(" · ")}</span>}
                      <span className="mt-1.5 flex w-full items-center justify-end gap-[7px] border-t border-[color:var(--look-rule,var(--border))] pt-2.5 text-[12px] font-[480] text-muted-foreground">
                        {bd && <Face name={bd} seed={o.bdOwner?.id} className="size-6 text-[10px]" />}
                        <span className="min-w-0 truncate">{bd ?? "Unassigned"}</span>
                      </span>
                    </Link>
                  );
                })}
              </section>
            );
          })}
        </div>
      ) : (
        <ListCard>
          <ListBody>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Owner</TableHead>
                  <TableHead>Property</TableHead>
                  <TableHead>Commercials</TableHead>
                  <TableHead>Stage</TableHead>
                  <TableHead>BD owner</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                  <TableHead className="w-[34px]">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell>
                      <RowTitle lead={<Face name={o.ownerName} seed={o.id} />} sub={o.companyName ?? undefined} href={`/owners/${o.id}`}>
                        {o.ownerName}
                      </RowTitle>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{propertyText(o) ?? "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">{commercialText(o) ?? "—"}</TableCell>
                    <TableCell>
                      <HallOwnerStatusPill status={o.contractStatus} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {o.bdOwner ? (
                        <span className="inline-flex items-center gap-2">
                          <Face name={o.bdOwner.name} seed={o.bdOwner.id} className="size-6 text-[10px]" />
                          {o.bdOwner.name?.split(" ")[0]}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">Unassigned</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <RowActions owner={o} />
                    </TableCell>
                    <TableRowChevron href={`/owners/${o.id}`} label={`Open ${o.ownerName}`} />
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ListBody>
        </ListCard>
      )}
    </div>
  );
}
