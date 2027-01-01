import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CheckCircle2, AlertTriangle, XCircle } from "lucide-react";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { PageHeader } from "@/components/layout/page-header";
import { getIntegrationHealth, summarise } from "@/lib/integrations/health";
import { Badge } from "@/components/ui/badge";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";

export const metadata: Metadata = { title: "Integration Health" };
// Reads live environment + config; must never be cached.
export const dynamic = "force-dynamic";

// ============================================================
// What is actually connected.
//
// Built after an audit found 42 environment variables the code reads that are
// absent in production — including the credential for every outbound
// integration. None of it surfaced anywhere, because each integration degrades
// silently when its key is missing, so the symptom presented as "the APIs keep
// failing" rather than "nothing is configured".
//
// This page exists so that can never be true again. It states, for every
// integration, whether it is live and — when it is not — the exact variable
// names required and what silently does not happen meanwhile.
// ============================================================

const TONE: Record<string, { tone: "teal" | "gold" | "red"; icon: typeof CheckCircle2; label: string }> = {
  LIVE: { tone: "teal", icon: CheckCircle2, label: "Healthy" },
  PARTIAL: { tone: "gold", icon: AlertTriangle, label: "Partly configured" },
  NOT_CONFIGURED: { tone: "red", icon: XCircle, label: "Not configured" },
};

export default async function IntegrationHealthPage() {
  const session = await auth();
  // Credential NAMES are infrastructure detail, not customer data — but they
  // still describe how this deployment is wired, so keep it behind the same
  // gate as the rest of settings.
  if (!session?.user || !hasPermission(session.user.role as string, "settings:read")) {
    redirect("/dashboard");
  }

  const rows = await getIntegrationHealth();
  const s = summarise(rows);

  const byCategory = rows.reduce<Record<string, typeof rows>>((acc, r) => {
    (acc[r.category] ??= []).push(r);
    return acc;
  }, {});

  return (
    <div className="space-y-5">
      <PageHeader
        title="Integration Health"
        description="Check messaging, payments, lead capture and document connections, and exactly what is missing for the ones that are off."
      />

      <MetricStrip>
        <StatTile label="Services" value={rows.length} sub="Checked on every visit" />
        <StatTile label="Healthy" value={s.live} sub="Connected and working" />
        <StatTile label="Partly configured" value={s.partial} sub="Some settings missing" />
        <StatTile label="Not configured" value={s.off} sub="Switched off until set up" />
      </MetricStrip>

      {s.off + s.partial > 0 && (
        <p className="rounded-[11px] border border-[#f0d9ad] bg-[#fff8ea] px-4 py-3 text-[13px] leading-relaxed text-[#6d4a17] dark:border-[#d99225]/30 dark:bg-[#d99225]/10 dark:text-[#f0c987]">
          Anything below that is not healthy fails <strong>silently</strong>: the code
          catches the missing credential and carries on, so no error reaches a
          screen or a log anyone reads. That is why unconfigured integrations
          look like intermittent API faults. Add the named variables in the
          hosting environment settings and redeploy; nothing in the code needs
          to change.
        </p>
      )}

      {Object.entries(byCategory).map(([category, items]) => (
        <SectionCard key={category} title={category} flush>
          <ul className="border-t border-[color:var(--look-rule,var(--border))]">
            {items.map((r) => {
              const tone = TONE[r.state];
              const Icon = tone.icon;
              return (
                <li
                  key={r.key}
                  className="flex items-start gap-[11px] border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 first:border-t-0 sm:px-[22px]"
                >
                  <IconTile tone={tone.tone}>
                    <Icon />
                  </IconTile>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <span className="text-[13.7px] font-[620] tracking-[-0.012em] text-foreground">{r.label}</span>
                      <Badge variant={tone.tone} dot>
                        {tone.label}
                      </Badge>
                    </div>

                    <p className="mt-[3px] text-[12.5px] leading-relaxed text-muted-foreground">{r.detail}</p>

                    {r.missing.length > 0 && (
                      <p className="mt-2 text-[12.5px] leading-relaxed">
                        <span className="text-muted-foreground">Needs: </span>
                        {r.missing.map((m, i) => (
                          <span key={m}>
                            {i > 0 && <span className="text-muted-foreground">, </span>}
                            <code className="break-all rounded bg-muted px-1 py-0.5 text-foreground">{m}</code>
                          </span>
                        ))}
                      </p>
                    )}

                    {r.authority && (
                      <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">{r.authority}</p>
                    )}

                    {r.state !== "LIVE" && (
                      <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
                        While off: {r.impact}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </SectionCard>
      ))}
    </div>
  );
}
