import Link from "next/link";
import { hiringWaitingParts, type HiringWaiting } from "@/lib/hr-ops/recruitment";

/**
 * Everything waiting for this person in hiring, and where each part is
 * decided — the same count My Work and the approval centre show. Items kept
 * on the other page get a link there.
 */
export function HiringWaitingNote({ waiting, here }: { waiting: HiringWaiting | undefined; here: "approvals" | "my-part" }) {
  if (!waiting || !waiting.total) return null;
  // Approvals show on both pages. Scorecards and evaluations are on My part; the rest on the approvals page.
  const elsewhere =
    here === "approvals"
      ? hiringWaitingParts({ ...waiting, requisitions: 0, approvals: 0, conflicts: 0, evaluatorsNeeded: 0 })
      : hiringWaitingParts({ ...waiting, approvals: 0, interviews: 0, evaluations: 0 });
  const other = here === "approvals" ? { href: "/hr-ops/recruitment/my-part", label: "My part in hiring" } : { href: "/hr-ops/recruitment/approvals", label: "Recruitment approvals" };
  return (
    <p className="text-body">
      Waiting for you in hiring: <span className="font-semibold">{waiting.total}</span> ({hiringWaitingParts(waiting).join(", ")}).
      {elsewhere.length > 0 && (
        <>
          {" "}Open <Link className="underline" href={other.href}>{other.label}</Link> for {elsewhere.join(", ")}.
        </>
      )}
    </p>
  );
}
