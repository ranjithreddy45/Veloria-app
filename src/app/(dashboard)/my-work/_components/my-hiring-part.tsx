import Link from "next/link";
import { Briefcase } from "lucide-react";
import { hiringWaitingParts, type HiringWaiting } from "@/lib/hr-ops/recruitment";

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
    <Link href={mine ? "/hr-ops/recruitment/my-part" : "/hr-ops/recruitment/approvals"} className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 hover:border-primary/40">
      <Briefcase className="size-5 text-muted-foreground" />
      <span className="text-body">
        Hiring: <span className="font-semibold">{waiting.total}</span> waiting for you ({hiringWaitingParts(waiting).join(", ")})
      </span>
    </Link>
  );
}
