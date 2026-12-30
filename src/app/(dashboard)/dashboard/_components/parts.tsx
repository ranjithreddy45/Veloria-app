import * as React from "react";
import Link from "next/link";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// The dashboard's shared pieces: one card, one text link, one row link, one
// period picker, so every tab reads as the same page.

export const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-primary/60";
export const TEXT_LINK = `inline-flex min-h-10 items-center gap-1.5 rounded-md text-body font-semibold text-primary underline-offset-4 hover:underline ${FOCUS}`;
export const OUTLINE_BUTTON = `inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-body font-semibold text-foreground transition-colors hover:bg-muted ${FOCUS}`;

/** One card. `icon` only where the title needs it; `aside` sits on the title's row. */
export function Sheet({ id, title, note, icon: Icon, aside, children, className }: { id?: string; title: string; note?: React.ReactNode; icon?: LucideIcon; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section id={id} aria-label={title} className={cn("flex min-w-0 scroll-mt-24 flex-col rounded-[22px] border border-border bg-card p-4 shadow-card sm:p-6", className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2.5 text-lede font-bold tracking-[-0.015em] text-foreground">
            {Icon && <Icon className="size-5 shrink-0 text-primary" aria-hidden />}
            {title}
          </h2>
          {note && <p className="mt-0.5 text-body text-muted-foreground">{note}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A link where the person may open the page; the same box without a link otherwise. */
export function MaybeLink({ href, className, title, children }: { href: string | null; className?: string; title?: string; children: React.ReactNode }) {
  return href ? (
    <Link href={href} className={`${className ?? ""} ${FOCUS}`} title={title}>
      {children}
    </Link>
  ) : (
    <div className={className} title={title}>
      {children}
    </div>
  );
}

/** Words that open a list when there is one to open; plain words otherwise. */
export function TextLink({ href, className, children }: { href: string | null; className?: string; children: React.ReactNode }) {
  return href ? (
    <Link href={href} className={`underline-offset-2 hover:underline ${FOCUS} ${className ?? ""}`}>
      {children}
    </Link>
  ) : (
    <span className={className}>{children}</span>
  );
}

export function PeriodSelect<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly T[]; onChange: (v: T) => void }) {
  return (
    <span className="relative shrink-0">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)} className={`min-h-10 cursor-pointer appearance-none rounded-xl border border-border bg-card pl-3.5 pr-9 text-body font-semibold text-foreground hover:bg-muted ${FOCUS}`}>
        {options.map((o) => (
          <option key={o} value={o}>
            {o.charAt(0) + o.slice(1).toLowerCase()}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
    </span>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-8 text-center text-body text-muted-foreground">{children}</p>;
}
