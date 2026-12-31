import Link from "next/link";
import type { Ref } from "@/lib/hr-ops/scorecard";
import { REF_TYPE_LABEL, refLink, type CrmAccess } from "@/lib/hr-ops/scorecard-links";

/** A count that opens its records in place (or only the count, when the viewer may not open them). A record links only where `crm` lets the viewer open it. */
export function RefCount({ refs, open, crm }: { refs: Ref[]; open: boolean; crm?: CrmAccess }) {
  if (!refs.length || !open) return <span className="tabular-nums">{refs.length}</span>;
  return (
    <details>
      <summary className="cursor-pointer tabular-nums hover:underline">{refs.length}</summary>
      <ul className="mt-1 space-y-0.5 text-meta">
        {refs.map((r) => {
          const href = refLink(r, crm);
          const text = r.label ?? `${REF_TYPE_LABEL[r.type] ?? r.type} ${r.id.slice(-6)}`;
          return <li key={`${r.type}:${r.id}`}>{href ? <Link className="hover:underline" href={href}>{text}</Link> : text}</li>;
        })}
      </ul>
    </details>
  );
}
