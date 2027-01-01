import type React from "react";
import Link from "next/link";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

// ============================================================
// LookBanner: the pale green line that opens a set-up page in the owner's
// design of 1 Jan 2027 ("2 active · what this page controls · where it is
// used"). One bold fact, one quiet sentence, and an optional link to the page
// that uses the set-up. No "use client": works in a server page.
//
// Only real facts go in `title` (a count the page already holds).
// ============================================================

export function LookBanner({
  title,
  children,
  href,
  linkLabel,
  icon,
  tone = "green",
  className,
}: {
  /** The bold fact: "3 active", "LOP days feed payroll". */
  title: React.ReactNode;
  /** One quiet sentence under it. */
  children?: React.ReactNode;
  /** Where the set-up is used. */
  href?: string;
  linkLabel?: string;
  icon?: React.ReactNode;
  /** green = all good / information; amber = something needs a look. */
  tone?: "green" | "amber";
  className?: string;
}) {
  return (
    <div
      data-slot="look-banner"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[13px] border p-[14px] sm:rounded-[14px] sm:px-[22px] sm:py-[17px]",
        tone === "green"
          ? "border-[#dee6e3] bg-[#eef6f3] text-[#244a3d] dark:border-[#249a77]/25 dark:bg-[#249a77]/10 dark:text-[#a5e0cd]"
          : "border-[#f0dfbd] bg-[#fff6e5] text-[#7a4a0c] dark:border-[#d99225]/30 dark:bg-[#d99225]/10 dark:text-[#f0c987]",
        className,
      )}
    >
      <span aria-hidden className="flex shrink-0 items-center [&>svg]:size-[22px]">
        {icon ?? <ShieldCheck />}
      </span>
      <span className="min-w-0 flex-[1_1_260px]">
        <strong className="block text-[13.7px] font-[650] leading-[1.4] tracking-[-0.012em]">{title}</strong>
        {children != null && <span className="mt-0.5 block text-[12.5px] leading-[1.5] opacity-85">{children}</span>}
      </span>
      {href !== undefined && linkLabel && (
        <Link
          href={href}
          className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-[8px] text-[12.5px] font-[620] text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring dark:text-[#f0b3c9]"
        >
          {linkLabel} <ArrowRight aria-hidden className="size-[14px]" />
        </Link>
      )}
    </div>
  );
}
