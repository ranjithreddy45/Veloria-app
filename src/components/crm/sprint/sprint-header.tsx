import type { ReactNode } from "react";

/** The heading every Sales sprint tab opens with: a small line, the title, and its buttons. */
export function SprintHeader({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <p className="text-detail font-semibold uppercase tracking-[0.1em] text-primary">{eyebrow}</p>
        <h1 className="mt-1">{title}</h1>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** The outline button the headers use for a link. */
export const HEADER_BUTTON =
  "inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-body font-semibold text-foreground shadow-card outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary/60";
export const HEADER_LINK = "inline-flex min-h-10 items-center gap-1.5 rounded-lg px-1 text-body font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60";
