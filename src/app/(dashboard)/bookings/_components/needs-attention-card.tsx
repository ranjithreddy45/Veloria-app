"use client";

import Link from "next/link";
import { CalendarClockIcon, ChevronRightIcon, CircleCheckBigIcon, WalletIcon, type LucideIcon } from "lucide-react";

import { LOOK_CARD } from "@/lib/ui/workspace-look";
import { cn } from "@/lib/utils";
import { FOCUS, RAIL_TITLE } from "./calendar-look";

// ============================================================
// "Needs attention": what the month's grid cannot say by itself.
// ------------------------------------------------------------
//   - Won deals without a slot, from today on. Marking a lead Won does not
//     block a slot, so the date still looks free until someone blocks it. The
//     row opens the List view with only those deals.
//   - Paid cancellations: a cancelled booking with money against it. Someone
//     paid for an event that is no longer on the calendar.
//   - Under the rows, how many other cancelled bookings the grid is hiding,
//     so a thin month does not read as a broken calendar.
// Every number is counted from what the page already loaded.
// ============================================================

interface NeedsAttentionCardProps {
  /** Won deals with no slot blocked, on dates from today on, this month. Null when this person cannot see leads. */
  wonWithoutSlot: number | null;
  /** Show those deals (the List view, narrowed to them). */
  onShowWonWithoutSlot: () => void;
  /** Cancelled bookings this month with money paid against them. */
  paidCancellations: number;
  /** The other cancelled bookings this month, hidden from the grid. */
  otherCancelled: number;
}

const ROW = `group flex min-h-[58px] w-full items-center gap-3 rounded-lg py-2 text-left ${FOCUS}`;

function RowBody({ icon: Icon, tint, title, note }: { icon: LucideIcon; tint: string; title: string; note: string }) {
  return (
    <>
      <span className={cn("inline-grid size-[34px] shrink-0 place-items-center rounded-[9px]", tint)} aria-hidden>
        <Icon className="size-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold leading-snug text-foreground">{title}</span>
        <span className="block text-[12.5px] leading-snug text-muted-foreground">{note}</span>
      </span>
      <ChevronRightIcon
        className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
        aria-hidden
      />
    </>
  );
}

export function NeedsAttentionCard({
  wonWithoutSlot,
  onShowWonWithoutSlot,
  paidCancellations,
  otherCancelled,
}: NeedsAttentionCardProps) {
  const won = wonWithoutSlot ?? 0;
  const total = won + paidCancellations;

  return (
    <section
      aria-label="Needs attention"
      className={`${LOOK_CARD} min-w-0 px-3.5 pb-3 pt-4 @min-[700px]/page:px-[22px] @min-[700px]/page:pb-3.5 @min-[700px]/page:pt-[18px]`}
    >
      <div className="flex items-center gap-2.5">
        <h2 className={RAIL_TITLE}>Needs attention</h2>
        {total > 0 && (
          <span
            className="inline-flex min-w-6 items-center justify-center rounded-[6px] bg-primary/10 px-1.5 py-0.5 text-[12px] font-bold leading-[1.35] tabular-nums text-primary"
            aria-label={`${total} to look at`}
          >
            {total}
          </span>
        )}
      </div>

      {total === 0 ? (
        <p className="flex items-center gap-2.5 py-4 text-[13.5px] text-muted-foreground">
          <CircleCheckBigIcon className="size-5 shrink-0 text-emerald-600 dark:text-emerald-300" aria-hidden />
          Nothing needs attention this month.
        </p>
      ) : (
        <ul className="mt-1.5 divide-y divide-border">
          {won > 0 && (
            <li>
              <button type="button" onClick={onShowWonWithoutSlot} className={ROW}>
                <RowBody
                  icon={CalendarClockIcon}
                  tint="bg-[#fdf0d2] text-[#a36a06] dark:bg-amber-400/15 dark:text-amber-200"
                  title={`${won} won ${won === 1 ? "deal" : "deals"} without a slot`}
                  note="From today on. Open each lead and block its slot."
                />
              </button>
            </li>
          )}
          {paidCancellations > 0 && (
            <li>
              <Link href="/bookings?status=CANCELLED" className={ROW}>
                <RowBody
                  icon={WalletIcon}
                  tint="bg-rose-100 text-rose-700 dark:bg-rose-400/15 dark:text-rose-200"
                  title={`${paidCancellations} paid ${paidCancellations === 1 ? "cancellation" : "cancellations"}`}
                  note={`Money was paid for ${paidCancellations === 1 ? "an event" : "events"} no longer on the calendar. Check ${
                    paidCancellations === 1 ? "it" : "them"
                  }.`}
                />
              </Link>
            </li>
          )}
        </ul>
      )}

      {/* Not something to act on, so it is not counted above; said so the grid's gaps are accounted for. */}
      {otherCancelled > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-border pt-1 text-[12.5px] leading-snug text-muted-foreground">
          <span>
            {otherCancelled} cancelled {otherCancelled === 1 ? "booking is" : "bookings are"} hidden this month.
          </span>
          <Link
            href="/bookings?status=CANCELLED"
            className={cn(
              "inline-flex min-h-10 items-center rounded-md font-semibold text-primary underline-offset-4 hover:underline",
              FOCUS
            )}
          >
            View cancelled
          </Link>
        </div>
      )}
    </section>
  );
}
