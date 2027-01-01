"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, CheckCheck, ChevronRight, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_LABEL, LOOK_LINE, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { formatDate } from "@/lib/utils";
import { acknowledgeDocument } from "@/actions/hr-documents.actions";

interface MyAckDoc {
  id: string; title: string; version: number; fileUrl: string | null;
  expiryDate: string | null; category: { name: string } | null;
  acknowledgements: { acknowledgedAt: string }[];
}

const RULE = "border-[color:var(--look-rule,var(--border))]";

// The policies on the left, the chosen one on the right (under the list on a
// phone). Still-to-acknowledge first, then the ones already signed off.
export function MyAckDocuments({ docs }: { docs: MyAckDoc[] }) {
  const router = useRouter();
  const sorted = React.useMemo(
    () => [...docs].sort((a, b) => Number(a.acknowledgements.length > 0) - Number(b.acknowledgements.length > 0)),
    [docs],
  );
  const [chosen, setChosen] = React.useState<string | null>(sorted[0]?.id ?? null);
  const [busy, setBusy] = React.useState(false);
  const detail = React.useRef<HTMLElement>(null);

  const doc = sorted.find((d) => d.id === chosen) ?? sorted[0];
  if (!doc) return null;
  const at = sorted.indexOf(doc);
  const next = sorted.length > 1 ? sorted[(at + 1) % sorted.length] : null;
  const ackedAt = doc.acknowledgements[0]?.acknowledgedAt ?? null;

  function open(id: string) {
    setChosen(id);
    // On a phone the policy sits under the list: bring it into view.
    if (window.matchMedia("(max-width: 1023px)").matches) {
      requestAnimationFrame(() => detail.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
    }
  }

  async function ack() {
    setBusy(true);
    const res = await acknowledgeDocument(doc.id);
    setBusy(false);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    toast.success("Acknowledged");
    router.refresh();
  }

  const facts: [string, string][] = [
    ["Category", doc.category?.name ?? "Uncategorised"],
    ["Version", `v${doc.version}`],
    ...(doc.expiryDate ? [["Valid till", formatDate(doc.expiryDate)] as [string, string]] : []),
    ["Your acknowledgement", ackedAt ? `Given on ${formatDate(ackedAt)}` : "Not given yet"],
  ];

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)] lg:gap-5">
      <SectionCard title="Policies" flush>
        <ul className={`border-t ${RULE}`}>
          {sorted.map((d, i) => {
            const on = d.id === doc.id;
            const done = d.acknowledgements.length > 0;
            return (
              <li key={d.id} className={`border-t first:border-t-0 ${RULE}`}>
                <button
                  type="button"
                  onClick={() => open(d.id)}
                  aria-current={on ? "true" : undefined}
                  className={`${LOOK_LINE} min-h-[56px] border-t-0 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${on ? "bg-accent hover:bg-accent" : ""}`}
                >
                  <IconTile tone={done ? "teal" : "purple"}>{done ? <Check /> : i + 1}</IconTile>
                  <span className="min-w-0 flex-1">
                    <span className={`${LOOK_ROW_NAME} truncate`}>{d.title}</span>
                    <span className={`${LOOK_ROW_SUB} truncate`}>{done ? "Acknowledged" : "Please acknowledge"}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-[#a09499]" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      </SectionCard>

      <SectionCard
        ref={detail}
        className="scroll-mt-24"
        title={doc.title}
        action={ackedAt ? <Badge variant="teal" dot>Acknowledged</Badge> : <Badge variant="gold" dot>Please acknowledge</Badge>}
      >
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className={LOOK_LABEL}>{label}</dt>
              <dd className="mt-0.5 break-words text-[14px] font-medium text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
        <p className={`mt-5 border-t pt-5 text-[13.5px] leading-[1.55] text-muted-foreground ${RULE}`}>
          {doc.fileUrl
            ? ackedAt
              ? "You have acknowledged this version. You can open it again any time."
              : "Open the policy and read it, then acknowledge it. HR keeps the date with your name."
            : ackedAt
              ? "You have acknowledged this version."
              : "HR has not attached a file to this policy. Ask HR for a copy, read it, then acknowledge it."}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {ackedAt ? (
            <span className="inline-flex min-h-10 items-center gap-1.5 text-[13.5px] font-medium text-success"><CheckCheck className="size-4" aria-hidden /> Acknowledged</span>
          ) : (
            <button type="button" className={`${LOOK_BUTTON_MAIN} max-sm:flex-1`} disabled={busy} onClick={ack}>
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} Acknowledge
            </button>
          )}
          {doc.fileUrl && (
            <a href={doc.fileUrl} target="_blank" rel="noopener noreferrer" className={`${LOOK_BUTTON} max-sm:flex-1`}>
              <ExternalLink className="size-4 text-primary" aria-hidden /> Open
            </a>
          )}
          {next && (
            <button type="button" className={`${LOOK_BUTTON} sm:ml-auto`} onClick={() => setChosen(next.id)} aria-label={`Next policy: ${next.title}`}>
              Next <ArrowRight className="size-4" aria-hidden />
            </button>
          )}
        </div>
      </SectionCard>
    </div>
  );
}
