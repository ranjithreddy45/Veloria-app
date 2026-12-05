import Link from "next/link";
import { SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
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
    <div className="surface-glass flex flex-col gap-3 rounded-[22px] p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted-foreground">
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
          className="sm:w-72"
        />
        <Button type="submit" variant="secondary">
          <SearchIcon className="mr-1.5 size-4" />
          Search
        </Button>
        {query && (
          <Button asChild variant="ghost">
            <Link href={action}>Clear</Link>
          </Button>
        )}
      </form>
    </div>
  );
}
