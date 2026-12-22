// ============================================================
// /fix-list: the CRM chases the team until the data is right.
// Owner decision, 22 Dec 2026 (docs/fix-list/SPEC.md):
// - everyone sees "My fix list" (their open items, by check);
// - a reporting manager also sees "My team" (direct reports, oldest first);
// - SUPER_ADMIN / ADMIN and HR-ops CEO / Management see "Everyone" and every
//   "This is correct" with its reason (a manager sees their team's).
// Who sees what: src/lib/fix-list/access.ts. Read-only except the
// "This is correct" button (src/actions/fix-list.actions.ts).
// ============================================================

import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AlarmClock, ArrowUpRight, CheckCircle2, ListChecks, Users, UserRound } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { StatTile } from "@/components/ui/stat-tile";
import { isStaffRole } from "@/lib/roles";
import { TEAM_HIGHLIGHT_DAYS, ageText } from "@/lib/fix-list/access";
import { fixCheckLabel, fixCheckOrder } from "@/lib/fix-list/labels";
import { loadFixListPage, type FixRow } from "@/lib/fix-list/page-data.server";
import { MarkCorrectButton } from "./_components/mark-correct-button";

export const metadata: Metadata = { title: "Fix list · Veloria Grand" };

/** Longest list drawn per check on "My fix list"; the rest is counted. */
const MINE_PER_GROUP = 50;
/** Longest list drawn per person on "My team". */
const TEAM_PER_PERSON = 20;
/** Items this old are in the 7 PM report (SPEC rule 3). */
const WEEK_OLD_DAYS = 7;

const CARD = "gap-0 p-4 sm:p-5";
const TH = "whitespace-nowrap px-2 py-1.5 font-medium sm:px-3";
const TD = "whitespace-nowrap px-2 py-2 sm:px-3";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const WHEN = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** Age pill: plain under 3 days, amber from 3 (the manager is told), red from 7 (in the 7 PM report). */
function AgePill({ days, highlight = true }: { days: number; highlight?: boolean }) {
  const variant = !highlight ? "outline" : days >= WEEK_OLD_DAYS ? "destructive" : days >= TEAM_HIGHLIGHT_DAYS ? "warning" : "outline";
  return (
    <Badge variant={variant} title={days >= WEEK_OLD_DAYS ? "In the 7 PM report" : days >= TEAM_HIGHLIGHT_DAYS ? "Your manager is told" : undefined}>
      {days <= 0 ? "New today" : ageText(days)}
    </Badge>
  );
}

/** One item: what it is, how old, and the two things you can do. */
function ItemRow({ item, showCheck }: { item: FixRow; showCheck?: boolean }) {
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-3">
      <div className="min-w-0 flex-1">
        {showCheck && <p className="text-meta text-muted-foreground">{fixCheckLabel(item.checkKey).title}</p>}
        <p className="text-body break-words text-foreground">{item.label}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <AgePill days={item.ageDays} />
        <Button asChild size="sm">
          <Link href={item.href}>
            Fix it
            <ArrowUpRight />
          </Link>
        </Button>
        <MarkCorrectButton itemId={item.id} label={item.label} />
      </div>
    </li>
  );
}

export default async function FixListPage() {
  const session = await auth();
  const user = session?.user;
  if (!user?.id) redirect("/sign-in");
  if (!isStaffRole(user.role)) redirect("/not-authorized");

  const data = await loadFixListPage({ id: user.id, role: user.role });
  const teamOld = data.team?.reduce((n, p) => n + p.items.filter((i) => i.ageDays >= TEAM_HIGHLIGHT_DAYS).length, 0) ?? 0;
  const teamOpen = data.team?.reduce((n, p) => n + p.items.length, 0) ?? 0;
  const everyoneOpen = data.everyone?.reduce((n, p) => n + p.open, 0) ?? 0;
  const everyoneChecks = data.everyone
    ? [...new Set(data.everyone.flatMap((p) => p.perCheck.map((c) => c.checkKey)))].sort((a, b) => fixCheckOrder(a) - fixCheckOrder(b))
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fix list"
        description="Things in the CRM that need correcting. You get one reminder a day until each one is fixed; it disappears by itself once the data is right."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="My items to fix"
          value={data.mineCount}
          accent={data.mineCount ? "amber" : "emerald"}
          icon={<ListChecks className="size-4" />}
          sub={data.mineCount ? `Oldest: ${ageText(data.mineOldestDays)}` : "All clear"}
          className="h-full"
        />
        {data.team && (
          <StatTile
            label="My team"
            value={teamOpen}
            accent="indigo"
            icon={<Users className="size-4" />}
            sub={`${teamOld} open for ${TEAM_HIGHLIGHT_DAYS}+ days`}
            className="h-full"
          />
        )}
        {data.everyone && (
          <StatTile
            label="Everyone"
            value={everyoneOpen}
            accent="cyan"
            icon={<UserRound className="size-4" />}
            sub={plural(data.everyone.length, "person has items", "people have items")}
            className="h-full"
          />
        )}
        {data.everyone && (
          <StatTile
            label="Open a week or more"
            value={data.everyone.filter((p) => p.oldestDays >= WEEK_OLD_DAYS).length}
            accent="gold"
            icon={<AlarmClock className="size-4" />}
            sub="People in the 7 PM report"
            className="h-full"
          />
        )}
      </div>

      {/* ---- My fix list ---- */}
      <section aria-label="My fix list" className="space-y-4">
        <h2 className="text-base font-bold text-foreground">My fix list</h2>
        {data.mine.length === 0 ? (
          <Card className={CARD}>
            <EmptyState
              icon={<CheckCircle2 />}
              tone="success"
              title="Nothing to fix"
              description="Your CRM data looks right. Thank you!"
              className="py-10"
            />
          </Card>
        ) : (
          data.mine.map((g) => (
            <Card key={g.checkKey} className={CARD}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-copy font-semibold text-foreground">{g.title}</h3>
                <Badge variant="secondary">{g.items.length}</Badge>
              </div>
              <p className="mt-1 text-detail text-muted-foreground">{g.howToFix}</p>
              <ul className="mt-2 divide-y divide-border/60">
                {g.items.slice(0, MINE_PER_GROUP).map((item) => (
                  <ItemRow key={item.id} item={item} />
                ))}
              </ul>
              {g.items.length > MINE_PER_GROUP && (
                <p className="mt-2 text-meta text-muted-foreground">
                  Showing the oldest {MINE_PER_GROUP} of {g.items.length}. Fix these first and the rest move up.
                </p>
              )}
            </Card>
          ))
        )}
      </section>

      {/* ---- My team ---- */}
      {data.team && (
        <section aria-label="My team" className="space-y-4">
          <div>
            <h2 className="text-base font-bold text-foreground">My team</h2>
            <p className="text-detail text-muted-foreground">
              People who report to you. Amber items are {TEAM_HIGHLIGHT_DAYS}+ days old, red ones a week or more.
            </p>
          </div>
          {data.team.length === 0 ? (
            <Card className={CARD}>
              <EmptyState icon={<CheckCircle2 />} tone="success" title="Nothing to fix" description="Your team has nothing to fix right now." className="py-10" />
            </Card>
          ) : (
            data.team.map((p) => (
              <Card key={p.userId} className={CARD}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-copy font-semibold text-foreground">{p.name}</h3>
                  <Badge variant="secondary">{plural(p.items.length, "item", "items")}</Badge>
                  <span className="text-meta text-muted-foreground">oldest {ageText(p.oldestDays)}</span>
                </div>
                <ul className="mt-2 divide-y divide-border/60">
                  {p.items.slice(0, TEAM_PER_PERSON).map((item) => (
                    <ItemRow key={item.id} item={item} showCheck />
                  ))}
                </ul>
                {p.items.length > TEAM_PER_PERSON && (
                  <p className="mt-2 text-meta text-muted-foreground">
                    Showing the oldest {TEAM_PER_PERSON} of {p.items.length}.
                  </p>
                )}
              </Card>
            ))
          )}
        </section>
      )}

      {/* ---- Everyone ---- */}
      {data.everyone && (
        <section aria-label="Everyone">
          <Card className={CARD}>
            <h2 className="text-base font-bold text-foreground">Everyone</h2>
            <p className="text-detail text-muted-foreground">
              {data.everyone.length === 0
                ? "Nobody has anything to fix."
                : `${plural(everyoneOpen, "item", "items")} to fix across ${plural(data.everyone.length, "person", "people")}, oldest first.`}
            </p>
            {data.everyone.length > 0 && (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-body">
                  <thead>
                    <tr className="border-b border-border text-left text-meta text-muted-foreground">
                      <th scope="col" className={TH}>
                        Person
                      </th>
                      <th scope="col" className={`${TH} text-right`}>
                        To fix
                      </th>
                      <th scope="col" className={TH}>
                        Oldest
                      </th>
                      {everyoneChecks.map((k) => (
                        <th key={k} scope="col" className={`${TH} text-right`} title={fixCheckLabel(k).title}>
                          {fixCheckLabel(k).short}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.everyone.map((p) => {
                      const counts = new Map(p.perCheck.map((c) => [c.checkKey, c.count]));
                      return (
                        <tr key={p.userId} className="border-b border-border/50 last:border-0">
                          <td className={`${TD} font-medium`}>{p.name}</td>
                          <td className={`${TD} text-right font-semibold tabular-nums`}>{p.open}</td>
                          <td className={TD}>
                            <AgePill days={p.oldestDays} />
                          </td>
                          {everyoneChecks.map((k) => (
                            <td key={k} className={`${TD} text-right tabular-nums`}>
                              {counts.get(k) ?? <span className="text-muted-foreground">–</span>}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </section>
      )}

      {/* ---- Marked "This is correct" ---- */}
      {data.dismissedScope && (
        <section aria-label="Marked correct">
          <Card className={CARD}>
            <h2 className="text-base font-bold text-foreground">Marked &ldquo;This is correct&rdquo;</h2>
            <p className="text-detail text-muted-foreground">
              {data.dismissed.length === 0
                ? data.dismissedScope === "all"
                  ? "Nobody has marked anything as correct yet."
                  : "Nobody in your team has marked anything as correct yet."
                : data.dismissedScope === "all"
                  ? "Every item someone said needs no fix, with their reason. Newest first."
                  : "Items your team said need no fix, with their reason. Newest first."}
            </p>
            {data.dismissed.length > 0 && (
              <ul className="mt-2 divide-y divide-border/60">
                {data.dismissed.map((d) => (
                  <li key={d.id} className="py-3">
                    <p className="text-meta text-muted-foreground">{d.title}</p>
                    <p className="text-body break-words">
                      <Link href={d.href} className="font-medium text-primary hover:underline">
                        {d.label}
                      </Link>
                      {d.nowFixed && (
                        <Badge variant="success" className="ml-2 align-middle">
                          Now fixed
                        </Badge>
                      )}
                    </p>
                    <p className="mt-1 text-detail break-words text-foreground/85">&ldquo;{d.reason}&rdquo;</p>
                    <p className="mt-0.5 text-meta text-muted-foreground">
                      {d.byName === d.ownerName ? d.byName : `${d.byName} (for ${d.ownerName})`} · {WHEN.format(d.dismissedAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      )}
    </div>
  );
}
