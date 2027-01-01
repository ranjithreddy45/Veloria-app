"use client";

import Link from "next/link";
import { CalendarClock, Settings2, Wallet } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PageMoreMenuTrigger } from "@/components/ui/quick-actions";

// The HR set-up pages for leave (balances, leave types, holidays), kept in the
// heading's "..." menu so the row holds only what people use every day. A
// client component on purpose: a menu trigger built in a server page can be
// dropped by Radix Slot (see the note in src/components/ui/quick-actions.tsx).
export function LeaveAdminMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <PageMoreMenuTrigger look aria-label="Leave set-up" title="Leave set-up" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>Leave set-up</DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <Link href="/people/leave/balances"><Wallet className="size-4 text-emerald-600" /> Balances</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/people/leave/types"><Settings2 className="size-4 text-indigo-500" /> Leave types</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/people/leave/holidays"><CalendarClock className="size-4 text-amber-600" /> Holidays</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
