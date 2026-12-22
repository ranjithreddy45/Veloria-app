// Small server-safe pieces shared by the money pages (screen 4 and its records).
import Link from "next/link";
import { EmptyState } from "@/components/ui/empty-state";
import { Landmark } from "lucide-react";
import { shortRupees } from "@/lib/finance-ops/checks";
import { dayLabel } from "@/lib/finance-ops/forecast";
import { round1, type ScoredNumber } from "@/lib/finance-ops/five-numbers";

export const VIEW_OF: Record<string, string> = { paid3d: "paid", matched: "matched", onTime: "on-time", profit7d: "profit", closed: "close" };

export function MoneyOff() {
  return <EmptyState icon={<Landmark className="size-5" />} title="Finance controls are off" description="Turn on Finance controls in HR-ops settings to see money at a glance." />;
}

export function NotForYou() {
  return <EmptyState icon={<Landmark className="size-5" />} title="Only the MD and Finance see this" description="The bank balance, the cash forecast and payments are for the MD and Finance." />;
}

export function monthTitle(month: string) {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

export function asOf(todayKey: string) {
  return new Date(`${todayKey}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export const money = (n: number | null | undefined) => (n == null ? "Not known" : shortRupees(n));
export const day = (k: string | null | undefined) => (k ? dayLabel(k) : "—");

/** Where today's bank figure comes from (review fix 11). */
export function bankSource(b: { asOfKey: string; statement: number; receivedSince: number; paidSince: number } | null): string {
  if (!b) return "No bank statement imported yet.";
  const parts = [`Statement of ${dayLabel(b.asOfKey)}: ${shortRupees(b.statement)}`];
  if (b.receivedSince) parts.push(`plus ${shortRupees(b.receivedSince)} received since`);
  if (b.paidSince) parts.push(`less ${shortRupees(b.paidSince)} paid since`);
  return `${parts.join(", ")}.`;
}

/** "Now" cell: red only with words (spec §6). */
export function NowCell({ r }: { r: ScoredNumber & { closedKey?: string | null } }) {
  if (r.leftOut) return <span className="text-muted-foreground">No records</span>;
  if (r.key === "closed") {
    const share = r.maxPoints ? (r.points ?? 0) / r.maxPoints : 0;
    return share === 1 ? <span>On time</span> : <span className="font-semibold text-destructive">{share > 0 ? "Late, half points" : "Late"}</span>;
  }
  const pct = Math.round(r.pct ?? 0);
  const below = (r.pct ?? 0) < r.target;
  return below ? <span className="font-semibold text-destructive">{pct}% · below target</span> : <span>{pct}%</span>;
}

export function PointsCell({ r }: { r: ScoredNumber }) {
  if (r.leftOut) return <span className="text-muted-foreground">Left out, points spread</span>;
  return (
    <span className={(r.points ?? 0) + 0.05 < r.maxPoints ? "font-semibold text-destructive" : undefined}>
      {round1(r.points ?? 0).toFixed(1)} of {round1(r.maxPoints).toFixed(r.maxPoints % 1 ? 1 : 0)}
    </span>
  );
}

export function targetText(r: ScoredNumber, month: string) {
  return r.key === "closed" ? `${r.target} ${new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" })}` : `${r.target}%`;
}

export function BackToGlance({ month }: { month?: string }) {
  return (
    <Link href={month ? `/finance/money?month=${month}` : "/finance/money"} className="text-meta font-medium text-primary underline-offset-4 hover:underline">
      ← Money at a glance
    </Link>
  );
}
