"use client";

import type React from "react";
import Link from "next/link";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PageMoreMenuTrigger } from "@/components/ui/quick-actions";

// ============================================================
// MoreLinks: the "..." button at the end of a page's heading buttons, for
// the links a page needs only now and then (settings, a second list, the
// older screen). Each item is a plain link, so who may open it is still
// decided by the page it leads to. The page passes only the items this
// viewer should see; with none, nothing is drawn.
// ============================================================

export interface MoreLink {
  href: string;
  label: string;
  /** A small icon, already rendered: <Settings2 />. */
  icon?: React.ReactNode;
}

export function MoreLinks({ items, label = "More actions" }: { items: (MoreLink | null | false | undefined)[]; label?: string }) {
  const shown = items.filter((i): i is MoreLink => !!i);
  if (shown.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <PageMoreMenuTrigger look aria-label={label} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {shown.map((i) => (
          <DropdownMenuItem key={i.href} asChild>
            <Link href={i.href}>
              {i.icon}
              {i.label}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
