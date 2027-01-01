// ============================================================
// Small helpers for the People pages, built on the app's page look
// (src/lib/ui/workspace-look.ts). Nothing here adds a new style: each string
// only fits a shared look constant onto a form control, so the filters in a
// list card's toolbar match its buttons.
// ============================================================

import { LOOK_TOOL } from "@/lib/ui/workspace-look";

/** A <SelectTrigger> that sits in a list card's toolbar. */
export const TOOL_SELECT = `${LOOK_TOOL} w-auto min-w-0 justify-between gap-1.5`;

/** The same trigger while its choice is narrowing the list. */
export const TOOL_SELECT_ON = `${TOOL_SELECT} border-primary bg-primary/5 text-primary`;

/** A date, month or text <Input> that sits in a list card's toolbar. */
export const TOOL_INPUT =
  "h-10 w-auto min-w-0 rounded-[10px] border-border bg-card px-3 text-[13px] shadow-none md:h-[38px]";

/** The small word above a toolbar control ("From", "To"). */
export const TOOL_FIELD_LABEL = "mb-1 block text-[12px] font-semibold text-muted-foreground";
