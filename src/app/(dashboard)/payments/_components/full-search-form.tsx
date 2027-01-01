import Link from "next/link";
import { SearchIcon } from "lucide-react";
import { LOOK_BUTTON, LOOK_CARD } from "@/lib/ui/workspace-look";
import { Input } from "@/components/ui/input";

// ============================================================
// Search the WHOLE table on the server. The list below loads only the newest
// rows, and its own search box only looks through those. This plain GET form
// (?q=) reaches older rows too. Shown when the list is cut short or a search
// is active. Shared by /payments and /invoices.
// ============================================================

export function FullSearchForm({
  action,
  query,
  shown,
  total,
  noun,
  placeholder,
}: {
  /** The page's own path, e.g. "/payments". */
  action: string;
  query: string;
  shown: number;
  total: number;
  /** Plural noun, e.g. "payments". */
  noun: string;
  placeholder: string;
}) {
  return (
    <div className={`${LOOK_CARD} flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between`}>
      <p className="text-[13px] leading-relaxed text-muted-foreground">
        {query ? (
          <>
            <span className="font-medium text-foreground numeric">{total}</span> {noun} match &ldquo;{query}&rdquo;
            {total > shown ? ` (showing the newest ${shown})` : ""}.
          </>
        ) : (
          <>
            Showing the newest <span className="font-medium text-foreground numeric">{shown}</span> of{" "}
            <span className="numeric">{total}</span> {noun}. Search to find an older one.
          </>
        )}
      </p>
      <form method="get" action={action} className="flex w-full gap-2 sm:w-auto">
        <Input
          name="q"
          defaultValue={query}
          placeholder={placeholder}
          aria-label={placeholder}
          className="h-10 min-w-0 rounded-[10px] sm:w-72"
        />
        <button type="submit" className={LOOK_BUTTON}>
          <SearchIcon className="size-4" />
          Search
        </button>
        {query && (
          <Link
            href={action}
            className="inline-flex h-10 shrink-0 items-center rounded-[10px] px-2 text-[13px] font-semibold text-muted-foreground hover:text-primary"
          >
            Clear
          </Link>
        )}
      </form>
    </div>
  );
}
