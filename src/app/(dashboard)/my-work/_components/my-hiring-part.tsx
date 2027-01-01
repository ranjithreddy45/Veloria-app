import Link from "next/link";
import { Briefcase } from "lucide-react";
import { hiringWaitingParts, type HiringWaiting } from "@/lib/hr-ops/recruitment";
import { LOOK_CARD } from "@/lib/ui/workspace-look";

/**
 * Hiring items waiting for me — HR-ops Phase 4. The same count the approval
 * centre shows (one definition, `hiringWaiting`), with what it is made of.
 * Opens My part in hiring when anything is mine to do there, else the
 * recruitment approvals page. Hidden when none.
 */
export function MyHiringPart({ waiting }: { waiting: HiringWaiting | null }) {
  if (!waiting?.total) return null;
  const mine = waiting.approvals + waiting.interviews + waiting.evaluations;
  return (
    <Link href={mine ? "/hr-ops/recruitment/my-part" : "/hr-ops/recruitment/approvals"} className={`${LOOK_CARD} flex min-h-[52px] items-center gap-3 px-4 py-3 transition-colors hover:border-primary/40`}>
      <Briefcase className="size-5 shrink-0 text-violet-600 dark:text-violet-400" aria-hidden />
      <span className="min-w-0 text-[13.5px] text-foreground">
        Hiring: <span className="font-semibold">{waiting.total}</span> waiting for you ({hiringWaitingParts(waiting).join(", ")})
      </span>
    </Link>
  );
}
