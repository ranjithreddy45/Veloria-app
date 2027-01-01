import type * as React from "react";
import { cn } from "@/lib/utils";
import { LOOK_CARD } from "@/lib/ui/workspace-look";

// ============================================================
// LookCard: the Card primitive's box in the new page look.
// ------------------------------------------------------------
// Same layout as <Card> (a column, 24px gap, 24px top and bottom padding) so
// CardHeader / CardTitle / CardContent keep working inside it, but drawn as
// the white card from /leads and /dashboard: 17px corners, a 1px border and a
// very soft shadow (LOOK_CARD). The shared <Card> keeps its glass material
// because the finished pages use it; pages in the settings, reports and BD
// groups import this one under the name Card instead.
// `data-frame` tells a DataTable inside it to drop its own frame.
// ============================================================

export function LookCard({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card"
      data-frame=""
      className={cn(LOOK_CARD, "flex min-w-0 flex-col gap-6 py-6 text-card-foreground", className)}
      {...props}
    />
  );
}
