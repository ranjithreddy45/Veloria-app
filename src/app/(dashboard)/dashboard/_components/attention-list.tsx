"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, CircleCheckBig, FileCheck2, PhoneOutgoing, Users, Wallet, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { getFollowUpsFor } from "@/actions/dashboard-attention.actions";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { FollowUps } from "@/lib/home/needs-attention.server";
import { ATTENTION_PAGE, dueText, mixRows, verbFor, type AttentionKind, type AttentionRow } from "@/lib/home/needs-attention";
import { cn, formatINR } from "@/lib/utils";
import { leadsHref } from "./links";
import { FOCUS, OUTLINE_BUTTON, Sheet, TEXT_LINK } from "./parts";

export interface AttentionData {
  /** null = this person may not see leads. */
  followups: FollowUps | null;
  /** null = this person sees no collections. Every overdue payment they may see. */
  payments: AttentionRow[] | null;
  /** Set when the payments are only this person's: nobody else's can be shown. */
  paymentsOf: string | null;
  /** null = this person cannot open the approvals page. */
  approvals: { total: number; rows: AttentionRow[] } | null;
  /** A list this person should have did not load. */
  unavailable: boolean;
  /** Who can be picked. Empty = no picker. */
  people: { id: string; name: string }[];
  /** Whose list it opens on; null = everyone's. */
  startWith: string | null;
}

/**
 * What the list opens on, mixed and in order: the "Up next" card walks the same
 * rows, so the two always agree.
 */
export function openingRows(data: AttentionData): { rows: AttentionRow[]; total: number; lists: number } {
  const owner = data.startWith;
  const own = (rows: AttentionRow[]) => (owner ? rows.filter((r) => r.ownerId === owner) : rows);
  const payments = data.payments && (!owner || !data.paymentsOf || data.paymentsOf === owner) ? own(data.payments) : null;
  const approvals = data.approvals ? own(data.approvals.rows) : null;
  const lists = [data.followups?.rows, payments, approvals].filter((l): l is AttentionRow[] => !!l);
  const total = (data.followups?.total ?? 0) + (payments?.length ?? 0) + (approvals ? (owner ? approvals.length : data.approvals!.total) : 0);
  return { rows: mixRows(lists), total, lists: lists.length };
}

type Filter = "all" | AttentionKind;
const LOOK: Readonly<Record<AttentionKind, { icon: LucideIcon; chip: string }>> = {
  followup: { icon: PhoneOutgoing, chip: "bg-rose-500/12 text-rose-700 dark:text-rose-300" },
  payment: { icon: Wallet, chip: "bg-amber-500/18 text-amber-800 dark:text-amber-300" },
  approval: { icon: FileCheck2, chip: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300" },
};
const EVERYONE = "everyone";
const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const byOwner = (rows: AttentionRow[], owner: string | null) => (owner ? rows.filter((r) => r.ownerId === owner) : rows);

export function AttentionList({ data, viewerId, today }: { data: AttentionData; viewerId: string; today: string }) {
  const [owner, setOwner] = React.useState<string | null>(data.startWith);
  const [picked, setPicked] = React.useState<{ owner: string | null; data: FollowUps } | null>(null);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [page, setPage] = React.useState(0);
  const [loading, startLoading] = React.useTransition();

  // The person asked for last, so a slow answer for an earlier pick is dropped.
  const wanted = React.useRef(data.startWith);
  const pick = (value: string) => {
    const next = value === EVERYONE ? null : value;
    wanted.current = next;
    if (!data.followups || next === data.startWith) {
      setOwner(next);
      setPage(0);
      return;
    }
    startLoading(async () => {
      const res = await getFollowUpsFor(next).catch(() => null);
      if (wanted.current !== next) return;
      if (!res?.success) {
        toast.error("Could not load that person's list. Please try again.");
        return;
      }
      setPicked({ owner: next, data: res.data });
      setOwner(next);
      setPage(0);
    });
  };

  const followups = data.followups ? (owner !== data.startWith && picked?.owner === owner ? picked.data : data.followups) : null;
  const payments = data.payments && (!owner || !data.paymentsOf || data.paymentsOf === owner) ? byOwner(data.payments, owner) : null;
  const approvals = data.approvals ? { rows: byOwner(data.approvals.rows, owner), total: owner ? byOwner(data.approvals.rows, owner).length : data.approvals.total } : null;
  const lists: { key: AttentionKind; label: string; total: number; rows: AttentionRow[]; href: string }[] = [
    ...(followups ? [{ key: "followup" as const, label: "Follow-ups", total: followups.total, rows: followups.rows, href: leadsHref({ due: "waiting", owner }) }] : []),
    ...(payments ? [{ key: "payment" as const, label: "Payments", total: payments.length, rows: payments, href: owner && !data.paymentsOf ? `/collections?person=${owner}#overdue` : "/collections#overdue" }] : []),
    ...(approvals ? [{ key: "approval" as const, label: "Approvals", total: approvals.total, rows: approvals.rows, href: "/approvals" }] : []),
  ];
  const current = lists.find((l) => l.key === filter);
  const total = current ? current.total : lists.reduce((n, l) => n + l.total, 0);
  const rows = current ? current.rows : mixRows(lists.map((l) => l.rows));
  const start = Math.min(page * ATTENTION_PAGE, Math.max(0, rows.length - 1));
  const shown = rows.slice(start, start + ATTENTION_PAGE);
  const last = start + ATTENTION_PAGE >= rows.length;
  const nameOf = data.people.find((p) => p.id === owner)?.name;
  const choose = (f: Filter) => {
    setFilter(f);
    setPage(0);
  };

  return (
    <Sheet
      id="attention"
      title="Work queue"
      className="h-full"
      aside={
        data.people.length > 1 && (
          <DropdownMenu>
            <DropdownMenuTrigger className={`${OUTLINE_BUTTON} max-w-52`} aria-label={`Whose list: ${owner ? (owner === viewerId ? "mine" : nameOf) : "whole team"}`}>
              <Users className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{owner ? (owner === viewerId ? "Only mine" : first(nameOf ?? "")) : "Whole team"}</span>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 w-60 overflow-y-auto">
              <DropdownMenuRadioGroup value={owner ?? EVERYONE} onValueChange={pick}>
                <DropdownMenuRadioItem value={EVERYONE} className="min-h-10">Whole team</DropdownMenuRadioItem>
                {data.people.map((p) => (
                  <DropdownMenuRadioItem key={p.id} value={p.id} className="min-h-10">
                    <span className="truncate">{p.id === viewerId ? `${p.name} (me)` : p.name}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      }
    >
      {lists.length > 1 && (
        <div role="group" aria-label="What to show" className="-mx-1 mt-3 flex gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
          {[{ key: "all" as const, label: "All", total: lists.reduce((n, l) => n + l.total, 0) }, ...lists].map((f) => (
            <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => choose(f.key)} className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-body font-semibold transition-colors ${FOCUS} ${filter === f.key ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
              {f.label}
              <span className="numeric text-detail">{f.total.toLocaleString("en-IN")}</span>
            </button>
          ))}
        </div>
      )}

      <div className={cn("flex flex-1 flex-col transition-opacity", loading && "opacity-50")} aria-busy={loading}>
        {lists.length === 0 ? (
          <p className="py-10 text-center text-body text-muted-foreground">{data.unavailable ? "This list could not be loaded. Please refresh the page." : "Follow-ups, late payments and approvals show here for the people who handle them."}</p>
        ) : shown.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
            <CircleCheckBig className="size-7 text-emerald-600 dark:text-emerald-300" aria-hidden />
            <p className="text-copy font-semibold text-foreground">Nothing is waiting</p>
            <p className="text-body text-muted-foreground">{owner && owner !== viewerId ? `${first(nameOf ?? "This person")} is up to date.` : "You are up to date."}</p>
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {shown.map((r) => {
              const { icon: Icon, chip } = LOOK[r.kind];
              const who = r.ownerId === viewerId ? "You" : r.ownerName ? first(r.ownerName) : r.kind === "followup" ? "Nobody holds it" : null;
              const verb = verbFor(r, viewerId);
              return (
                <li key={r.id}>
                  <Link href={r.href} aria-label={`${verb}: ${r.name}, ${r.what}`} className={cn("group -mx-2 flex min-h-[62px] items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-muted/60 sm:gap-3.5", FOCUS)}>
                    <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", chip)} aria-hidden>
                      <Icon className="size-[19px]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-copy font-semibold text-foreground">{r.name}</span>
                      <span className="block text-body text-muted-foreground max-sm:line-clamp-2 sm:truncate">{[who, r.kind === "followup" ? r.what.replace(/ · follow-up due$/, "") : r.what].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="numeric shrink-0 text-right text-body font-medium">
                      {r.amount !== null && <span className="block text-foreground">{formatINR(Math.round(r.amount))}</span>}
                      {r.dueKey && <span className={cn("block", r.dueKey < today ? "text-rose-700 dark:text-rose-300" : "text-muted-foreground")}>{dueText(r.dueKey, today)}</span>}
                    </span>
                    <span className="hidden w-[104px] shrink-0 text-right text-body font-semibold text-primary group-hover:underline sm:block">{verb}</span>
                    <ChevronRight className="size-4 shrink-0 text-primary" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {rows.length > 0 && (
          <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3">
            <Link href={current?.href ?? "/my-work"} className={`${TEXT_LINK} min-w-0`}>
              {/* A count only where the page it opens holds that list; "My work" is the viewer's own. */}
              <span className="truncate">{current ? `All ${total.toLocaleString("en-IN")} ${total === 1 ? current.label.toLowerCase().replace(/s$/, "") : current.label.toLowerCase()}` : "My work"}</span>
              <ArrowRight className="size-4 shrink-0" aria-hidden />
            </Link>
            <div className="flex shrink-0 items-center gap-2">
              <p className="numeric mr-1 text-body text-muted-foreground max-sm:sr-only" aria-live="polite">
                {start + 1}–{start + shown.length} of {total.toLocaleString("en-IN")}
              </p>
              <button type="button" aria-label="Previous" disabled={start === 0} onClick={() => setPage(page - 1)} className={`${OUTLINE_BUTTON} size-10 justify-center !px-0 disabled:opacity-40`}>
                <ChevronLeft className="size-4" aria-hidden />
              </button>
              <button type="button" aria-label="Next" disabled={last} onClick={() => setPage(page + 1)} className={`${OUTLINE_BUTTON} size-10 justify-center !px-0 disabled:opacity-40`}>
                <ChevronRight className="size-4" aria-hidden />
              </button>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
