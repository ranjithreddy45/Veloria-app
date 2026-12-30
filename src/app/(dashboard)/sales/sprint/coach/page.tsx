import type { Metadata } from "next";
import Link from "next/link";
import { PracticeRoom } from "@/components/crm/sprint/practice-room";
import { HEADER_BUTTON, SprintHeader } from "@/components/crm/sprint/sprint-header";
import { requireSprint } from "@/lib/crm/sales-sprint.server";

// ============================================================
// Sales coach (owner's design, 30 Dec 2026): a private practice room. Six
// made-up conversations; a typed reply is checked in the browser against five
// skills by the words it uses (lib/crm/sales-coach). It is a guided practice,
// not an AI, and the page says so. Nothing is sent, saved or scored.
// ============================================================

export const metadata: Metadata = { title: "Sales coach" };
export const dynamic = "force-dynamic";

export default async function SalesCoachPage() {
  const { user } = await requireSprint();
  return (
    <div className="space-y-5 sm:space-y-6">
      <SprintHeader eyebrow={`${user.name || "You"} · Private practice`} title="Sales coach.">
        <span className="inline-flex min-h-10 items-center rounded-xl bg-primary/10 px-3.5 text-body font-semibold text-primary">Guided practice</span>
        <Link href="/sales/sprint" className={HEADER_BUTTON}>
          Plan my day
        </Link>
      </SprintHeader>

      <PracticeRoom />

      <p className="border-t border-border pt-4 text-detail text-muted-foreground">
        How it works: the coach looks for words and phrases in your reply, in English only. It is a practice aid, not an AI and not a judge of a real call: a good reply in other words can score low. Nobody else sees what you type.
      </p>
    </div>
  );
}
