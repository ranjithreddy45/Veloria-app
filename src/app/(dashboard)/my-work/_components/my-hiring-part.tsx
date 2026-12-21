import Link from "next/link";
import { Briefcase } from "lucide-react";

/** Hiring items waiting on me (approvals, scorecards, evaluations) — HR-ops Phase 4. Hidden when none. */
export function MyHiringPart({ count }: { count: number }) {
  if (!count) return null;
  return (
    <Link href="/hr-ops/recruitment/my-part" className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 hover:border-primary/40">
      <Briefcase className="size-5 text-muted-foreground" />
      <span className="text-body">
        Hiring: <span className="font-semibold">{count}</span> item{count === 1 ? "" : "s"} waiting on you (approvals, scorecards, evaluations)
      </span>
    </Link>
  );
}
