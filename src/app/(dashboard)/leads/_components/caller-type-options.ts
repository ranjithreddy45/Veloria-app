import { BadgeCheck, CircleHelp, Store, Users, type LucideIcon } from "lucide-react";
import type { CallerType } from "@/lib/crm/caller-type";

/** The four choices, in one place so the card and the list always agree. */
export const CALLER_OPTIONS: { type: CallerType; hint: string; icon: LucideIcon; tone: string; chip: string }[] = [
  {
    type: "CUSTOMER",
    hint: "Wants a hall or an event",
    icon: BadgeCheck,
    tone: "border-emerald-300 bg-emerald-50 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:hover:bg-emerald-950/70",
    chip: "bg-emerald-600 text-white",
  },
  {
    type: "VENDOR",
    hint: "Supplier or agency",
    icon: Store,
    tone: "border-amber-300 bg-amber-50 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:hover:bg-amber-950/70",
    chip: "bg-amber-500 text-white",
  },
  {
    type: "STAFF",
    hint: "Works with us",
    icon: Users,
    tone: "border-sky-300 bg-sky-50 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:hover:bg-sky-950/70",
    chip: "bg-sky-600 text-white",
  },
  {
    type: "OTHER",
    hint: "Wrong number, sales call",
    icon: CircleHelp,
    tone: "border-violet-300 bg-violet-50 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/40 dark:hover:bg-violet-950/70",
    chip: "bg-violet-600 text-white",
  },
];
