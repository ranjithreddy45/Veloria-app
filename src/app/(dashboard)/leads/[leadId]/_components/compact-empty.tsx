// ============================================================
// CompactEmpty — a one-row empty state for the lead page's activity cards
// (Site visits, Images). The shared EmptyState is a tall centred block (a
// 56px icon chip and 40-64px of padding), which made an empty card the
// tallest thing on the page. Same message and hint, one row.
// ============================================================

import type * as React from "react";

export function CompactEmpty({
  icon,
  title,
  hint,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  hint?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-dashed px-3 py-2.5">
      <span
        className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&>svg]:size-4"
        aria-hidden
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-body font-medium">{title}</p>
        {hint && <p className="text-detail text-muted-foreground">{hint}</p>}
      </div>
      {action}
    </div>
  );
}
