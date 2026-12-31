// ============================================================
// /fix-list: the CRM chases the team until the data is right.
// Owner decision, 22 Dec 2026 (docs/fix-list/SPEC.md):
// - everyone sees "My fix list" (their open items, by check);
// - a reporting manager also sees "My team" (direct reports, oldest first);
// - SUPER_ADMIN / ADMIN and HR-ops CEO / Management see "Everyone" and every
//   "This is correct" with its reason (a manager sees their team's).
// Who sees what: src/lib/fix-list/access.ts. Read-only except the
// "This is correct" button (src/actions/fix-list.actions.ts).
// - While FIX_LIST_MODE is not "on", only admins / management see the list
//   (a preview); everyone else gets a short "not switched on yet" notice.
// - Amber / red follow ESCALATION: whole IST days since the item was first in
//   a delivered reminder (firstNotifiedAt), amber from 3 (the manager is told),
//   red from 7 (the 7 PM report). "Problem since" is shown beside it.
// ============================================================

import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AlarmClock, ArrowUpRight, CheckCircle2, Eye, ListChecks, Users, UserRound } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { StatTile } from "@/components/ui/stat-tile";
import { LOOK_CARD, LOOK_CARD_TITLE, LOOK_THEAD_ROW } from "@/lib/ui/workspace-look";
import { isStaffRole } from "@/lib/roles";
import { TEAM_HIGHLIGHT_DAYS, ageText, fixListOpenFor, reminderStage, reminderText } from "@/lib/fix-list/access";
import { fixCheckLabel, fixCheckOrder } from "@/lib/fix-list/labels";
import { fixListModeNow, loadFixListPage, loadFixViewer, type FixRow } from "@/lib/fix-list/page-data.server";
import { MarkCorrectButton } from "./_components/mark-correct-button";

export const metadata: Metadata = { title: "Fix list · Veloria Grand" };

/** Longest list drawn per check on "My fix list"; the rest is counted. */
const MINE_PER_GROUP = 50;
/** Longest list drawn per person on "My team". */
const TEAM_PER_PERSON = 20;

const CARD = `${LOOK_CARD} min-w-0 p-4 sm:p-5`;
/** A section's heading on the page (My fix list, My team). */
const SECTION_TITLE = "text-[17px] font-bold leading-snug tracking-[-0.015em] text-foreground";
const NOTE = "text-[12.5px] leading-relaxed text-muted-foreground";
const TH = "whitespace-nowrap px-2 sm:px-3";
const TD = "whitespace-nowrap px-2 py-2 sm:px-3";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const DAY = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
const WHEN = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Reminder pill, by whole days since the first reminder (null = not reminded
 * yet, "new"): plain under 3 days, amber from 3 (the manager is told), red
 * from 7 (in the 7 PM report).
 */
function ReminderPill({ days }: { days: number | null }) {
  const stage = reminderStage(days);
  const variant = stage === "OWNER_REPORT" ? "destructive" : stage === "MANAGER" ? "warning" : "outline";
  const title =
    stage === "OWNER_REPORT"
      ? "Reminded for a week or more: in the 7 PM report"
      : stage === "MANAGER"
        ? `Reminded for ${TEAM_HIGHLIGHT_DAYS}+ days: the manager is told`
        : days == null
          ? "Not in a daily reminder yet"
          : undefined;
  return (
    <Badge variant={variant} title={title}>
      {reminderText(days)}
    </Badge>
  );
}

/** "Problem since 18 Dec (4 days)": when the data went wrong. Display only; escalation counts reminders. */
function ProblemSince({ since, days }: { since: Date; days: number }) {
  return (
    <span className="text-meta text-muted-foreground">
      Problem since {DAY.format(since)} ({ageText(days)})
    </span>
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
        <ProblemSince since={item.since} days={item.ageDays} />
        <ReminderPill days={item.remindedDays} />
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

  const mode = fixListModeNow();
  const viewer = await loadFixViewer({ id: user.id, role: user.role });
  if (!fixListOpenFor(viewer, mode)) {
    return (
      <div className="space-y-6">
        <PageHeader title="Fix list" description="Things in the CRM that need correcting." />
        <div className={CARD}>
          <EmptyState
            icon={<ListChecks />}
            title="The fix list isn't switched on yet"
            description="When it is, you'll see here anything in the CRM you need to correct, and get one reminder a day until it's fixed."
            className="py-10"
          />
        </div>
      </div>
    );
  }

  const data = await loadFixListPage({ id: user.id, role: user.role }, new Date(), { viewer, mode });
  const teamOld = data.team?.reduce((n, p) => n + p.escalated, 0) ?? 0;
  const teamOpen = data.team?.reduce((n, p) => n + p.items.length, 0) ?? 0;
  const everyoneOpen = data.everyone?.reduce((n, p) => n + p.open, 0) ?? 0;
  const everyoneChecks = data.everyone
    ? [...new Set(data.everyone.flatMap((p) => p.perCheck.map((c) => c.checkKey)))].sort((a, b) => fixCheckOrder(a) - fixCheckOrder(b))
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fix list"
        description="Things in the CRM that need correcting. You get one reminder a day until each one is fixed. An item goes away by itself once the data is right."
      />

      {data.mode !== "on" && (
        <div className={`${CARD} border-warning/40`}>
          <p className="flex items-start gap-2 text-detail text-foreground">
            <Eye className="mt-0.5 size-4 shrink-0 text-warning" />
            <span>
              <strong>Preview for admins and management.</strong> The fix list is {data.mode === "preview" ? "in preview" : "switched off"}, so staff
              don&rsquo;t see this page or its menu entry yet, and nobody else gets reminders. It opens for everyone when it is switched on.
            </span>
          </p>
        </div>
      )}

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
            sub={`${teamOld} reminded for ${TEAM_HIGHLIGHT_DAYS}+ days`}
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
            label="Reminded a week or more"
            value={data.everyone.filter((p) => reminderStage(p.maxRemindedDays) === "OWNER_REPORT").length}
            accent="gold"
            icon={<AlarmClock className="size-4" />}
            sub="People in the 7 PM report"
            className="h-full"
          />
        )}
      </div>

      {/* ---- My fix list ---- */}
      <section aria-label="My fix list" className="space-y-4">
        <h2 className={SECTION_TITLE}>My fix list</h2>
        {data.mine.length === 0 ? (
          <div className={CARD}>
            <EmptyState
              icon={<CheckCircle2 />}
              tone="success"
              title="Nothing to fix"
              description="Your CRM data looks right. Thank you!"
              className="py-10"
            />
          </div>
        ) : (
          data.mine.map((g) => (
            <div key={g.checkKey} className={CARD}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={LOOK_CARD_TITLE}>{g.title}</h3>
                <Badge variant="secondary">{g.items.length}</Badge>
              </div>
              <p className={`mt-1 ${NOTE}`}>{g.howToFix}</p>
              <ul className="mt-2 divide-y divide-border">
                {g.items.slice(0, MINE_PER_GROUP).map((item) => (
                  <ItemRow key={item.id} item={item} />
                ))}
              </ul>
              {g.items.length > MINE_PER_GROUP && (
                <p className="mt-2 text-meta text-muted-foreground">
                  Showing the oldest {MINE_PER_GROUP} of {g.items.length}. Fix these first and the rest move up.
                </p>
              )}
            </div>
          ))
        )}
      </section>

      {/* ---- My team ---- */}
      {data.team && (
        <section aria-label="My team" className="space-y-4">
          <div>
            <h2 className={SECTION_TITLE}>My team</h2>
            <p className={`mt-0.5 max-w-3xl ${NOTE}`}>
              People who report to you. Amber items have been in their daily reminder for {TEAM_HIGHLIGHT_DAYS}+ days (you are told), red
              ones a week or more (in the 7 PM report). &ldquo;New&rdquo; means not reminded yet.
            </p>
          </div>
          {data.team.length === 0 ? (
            <div className={CARD}>
              <EmptyState icon={<CheckCircle2 />} tone="success" title="Nothing to fix" description="Your team has nothing to fix right now." className="py-10" />
            </div>
          ) : (
            data.team.map((p) => (
              <div key={p.userId} className={CARD}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className={LOOK_CARD_TITLE}>{p.name}</h3>
                  <Badge variant="secondary">{plural(p.items.length, "item", "items")}</Badge>
                  {p.escalated > 0 && <Badge variant="warning">{`${p.escalated} reminded ${TEAM_HIGHLIGHT_DAYS}+ days`}</Badge>}
                  <span className="text-meta text-muted-foreground">oldest problem {ageText(p.oldestDays)}</span>
                </div>
                <ul className="mt-2 divide-y divide-border">
                  {p.items.slice(0, TEAM_PER_PERSON).map((item) => (
                    <ItemRow key={item.id} item={item} showCheck />
                  ))}
                </ul>
                {p.items.length > TEAM_PER_PERSON && (
                  <p className="mt-2 text-meta text-muted-foreground">
                    Showing the oldest {TEAM_PER_PERSON} of {p.items.length}.
                  </p>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* ---- Everyone ---- */}
      {data.everyone && (
        <section aria-label="Everyone">
          <div className={CARD}>
            <h2 className={LOOK_CARD_TITLE}>Everyone</h2>
            <p className={`mt-0.5 ${NOTE}`}>
              {data.everyone.length === 0
                ? "Nobody has anything to fix."
                : `${plural(everyoneOpen, "item", "items")} to fix across ${plural(data.everyone.length, "person", "people")}, oldest first.`}
            </p>
            {data.everyone.length > 0 && (
              <div className="-mx-4 mt-4 overflow-x-auto border-t border-border sm:-mx-5">
                <table className="w-full text-body">
                  <thead>
                    <tr className={LOOK_THEAD_ROW}>
                      <th scope="col" className={TH}>
                        Person
                      </th>
                      <th scope="col" className={`${TH} text-right`}>
                        To fix
                      </th>
                      <th scope="col" className={TH}>
                        Longest reminded
                      </th>
                      <th scope="col" className={TH}>
                        Oldest problem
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
                        <tr key={p.userId} className="border-b border-border last:border-0 hover:bg-muted/40">
                          <td className={`${TD} font-medium`}>{p.name}</td>
                          <td className={`${TD} text-right font-semibold tabular-nums`}>{p.open}</td>
                          <td className={TD}>
                            <ReminderPill days={p.maxRemindedDays} />
                          </td>
                          <td className={`${TD} text-muted-foreground`}>{ageText(p.oldestDays)}</td>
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
          </div>
        </section>
      )}

      {/* ---- Marked "This is correct" ---- */}
      {data.dismissedScope && (
        <section aria-label="Marked correct">
          <div className={CARD}>
            <h2 className={LOOK_CARD_TITLE}>Marked &ldquo;This is correct&rdquo;</h2>
            <p className={`mt-0.5 ${NOTE}`}>
              {data.dismissed.length === 0
                ? data.dismissedScope === "all"
                  ? "Nobody has marked anything as correct yet."
                  : "Nobody in your team has marked anything as correct yet."
                : data.dismissedScope === "all"
                  ? "Every item someone said needs no fix, with their reason. Newest first."
                  : "Items your team said need no fix, with their reason. Newest first."}
            </p>
            {data.dismissed.length > 0 && (
              <ul className="mt-2 divide-y divide-border">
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
          </div>
        </section>
      )}
    </div>
  );
}
