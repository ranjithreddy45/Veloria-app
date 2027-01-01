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
// - Layout (owner's design, 1 Jan 2027): a row of tiles, then ONE card,
//   "Corrections", with a switch between the lists this person may see
//   (Mine, My team, Everyone, Marked correct). The choice is ?view= in the
//   address; it only picks which of the already loaded lists is drawn.
// ============================================================

import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ArrowUpRight, CheckCircle2, Eye, ListChecks } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, SectionCard } from "@/components/ui/list-card";
import { StatTile } from "@/components/ui/stat-tile";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LOOK_CARD, LOOK_LABEL, LOOK_SWITCH, LOOK_SWITCH_ITEM, LOOK_SWITCH_ON } from "@/lib/ui/workspace-look";
import { isStaffRole } from "@/lib/roles";
import { TEAM_HIGHLIGHT_DAYS, ageText, fixListOpenFor, reminderStage, reminderText } from "@/lib/fix-list/access";
import { fixCheckLabel, fixCheckOrder } from "@/lib/fix-list/labels";
import { fixListModeNow, loadFixListPage, loadFixViewer, type FixRow } from "@/lib/fix-list/page-data.server";
import { MarkCorrectButton } from "./_components/mark-correct-button";

export const metadata: Metadata = { title: "Fix list · Veloria Grand" };

/** Longest list drawn per check on "Mine"; the rest is counted. */
const MINE_PER_GROUP = 50;
/** Longest list drawn per person on "My team". */
const TEAM_PER_PERSON = 20;

const CARD = `${LOOK_CARD} min-w-0 p-[15px] sm:p-[22px]`;
const NOTE = "text-[12.5px] leading-relaxed text-muted-foreground";
/** A hairline inside the Corrections card. */
const RULE = "border-[color:var(--look-rule,var(--border))]";
/** The heading of a group inside the card (a check, a person): side padding as the card's. */
const GROUP_HEAD = `border-t ${RULE} px-[15px] pt-4 pb-1 sm:px-[22px]`;

/** The four lists of the page. The switch keeps the choice in the address (?view=). */
type View = "mine" | "team" | "everyone" | "correct";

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

/** One item: what it is, how old, and the two things you can do. */
function ItemRow({ item, showCheck }: { item: FixRow; showCheck?: boolean }) {
  return (
    <li className={`flex flex-col gap-2.5 border-t ${RULE} px-[15px] py-3.5 first:border-t-0 sm:flex-row sm:items-center sm:gap-3 sm:px-[22px]`}>
      <div className="min-w-0 flex-1">
        <p className="break-words text-[13.7px] font-[620] leading-[1.4] tracking-[-0.012em] text-foreground">{item.label}</p>
        <p className="mt-[3px] text-[12px] leading-[1.4] text-muted-foreground">
          {showCheck && <>{fixCheckLabel(item.checkKey).title} · </>}
          Problem since {DAY.format(item.since)} ({ageText(item.ageDays)})
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ReminderPill days={item.remindedDays} />
        <Button asChild size="sm" className="min-h-9 max-sm:min-h-10">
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

export default async function FixListPage({ searchParams }: { searchParams: Promise<{ view?: string | string[] }> }) {
  const session = await auth();
  const user = session?.user;
  if (!user?.id) redirect("/sign-in");
  if (!isStaffRole(user.role)) redirect("/not-authorized");

  const mode = fixListModeNow();
  const viewer = await loadFixViewer({ id: user.id, role: user.role });
  if (!fixListOpenFor(viewer, mode)) {
    return (
      <div className="space-y-5">
        <PageHeader title="Fix list" description="Correct inconsistencies in the CRM, starting with the oldest reminders." />
        <div className={LOOK_CARD}>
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

  const weekOrMore = data.everyone?.filter((p) => reminderStage(p.maxRemindedDays) === "OWNER_REPORT").length ?? 0;

  // Which list is open. Only lists this person may see are offered; anything
  // else in the address falls back to their own items.
  const asked = (await searchParams).view;
  const wanted = Array.isArray(asked) ? asked[0] : asked;
  const views: { key: View; label: string; count: number }[] = [
    { key: "mine", label: "Mine", count: data.mineCount },
    ...(data.team ? [{ key: "team" as const, label: "My team", count: teamOpen }] : []),
    ...(data.everyone ? [{ key: "everyone" as const, label: "Everyone", count: everyoneOpen }] : []),
    ...(data.dismissedScope ? [{ key: "correct" as const, label: "Marked correct", count: data.dismissed.length }] : []),
  ];
  const view: View = views.find((v) => v.key === wanted)?.key ?? "mine";
  const hrefOf = (v: View) => (v === "mine" ? "/fix-list" : `/fix-list?view=${v}`);
  // The tile row fills its line whatever this person may see (1, 3, 4 or 5 tiles).
  const tileCount = 1 + (data.team ? 1 : 0) + (data.everyone ? 2 : 0) + (data.dismissedScope ? 1 : 0);
  const tileCols = tileCount >= 5 ? "lg:grid-cols-5" : tileCount === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4";

  return (
    <div className="space-y-5">
      <PageHeader
        title="Fix list"
        description="Correct inconsistencies in the CRM, starting with the oldest reminders. You get one reminder a day until each one is fixed; an item goes away by itself once the data is right."
      />

      {data.mode !== "on" && (
        <div className={`${CARD} border-warning/40`}>
          <p className="flex items-start gap-2 text-[13px] leading-relaxed text-foreground">
            <Eye className="mt-0.5 size-4 shrink-0 text-warning" />
            <span>
              <strong>Preview for admins and management.</strong> The fix list is {data.mode === "preview" ? "in preview" : "switched off"}, so staff
              don&rsquo;t see this page or its menu entry yet, and nobody else gets reminders. It opens for everyone when it is switched on.
            </span>
          </p>
        </div>
      )}

      {/* One tile per list; each opens its list below. */}
      <div className={`grid grid-cols-2 gap-3 ${tileCols} lg:gap-4`}>
        <StatTile
          label="Mine"
          value={data.mineCount}
          sub={data.mineCount ? `Oldest: ${ageText(data.mineOldestDays)}` : "All clear"}
          href={hrefOf("mine")}
          className="h-full"
        />
        {data.team && (
          <StatTile
            label="My team"
            value={teamOpen}
            sub={`${teamOld} reminded for ${TEAM_HIGHLIGHT_DAYS}+ days`}
            href={hrefOf("team")}
            className="h-full"
          />
        )}
        {data.everyone && (
          <StatTile
            label="Everyone"
            value={everyoneOpen}
            sub={plural(data.everyone.length, "person has items", "people have items")}
            href={hrefOf("everyone")}
            className="h-full"
          />
        )}
        {data.everyone && (
          <StatTile
            label="7 days or more"
            value={weekOrMore}
            sub="People in the 7 PM report"
            href={hrefOf("everyone")}
            className="h-full"
          />
        )}
        {data.dismissedScope && (
          <StatTile
            label="Marked correct"
            value={data.dismissed.length}
            sub="Checked and left as it is"
            href={hrefOf("correct")}
            className="h-full"
          />
        )}
      </div>

      <SectionCard
        title="Corrections"
        flush
        action={
          views.length > 1 ? (
            <nav aria-label="Which corrections" className={LOOK_SWITCH}>
              {views.map((v) => (
                <Link
                  key={v.key}
                  href={hrefOf(v.key)}
                  scroll={false}
                  aria-current={v.key === view ? "page" : undefined}
                  className={`${LOOK_SWITCH_ITEM} ${v.key === view ? LOOK_SWITCH_ON : ""}`}
                >
                  {v.label}
                  <span className="tabular-nums opacity-70">{v.count}</span>
                </Link>
              ))}
            </nav>
          ) : undefined
        }
      >
        {/* ---- Mine: my open items, by check ---- */}
        {view === "mine" && (
          <section aria-label="My fix list">
            {data.mine.length === 0 ? (
              <div className={`border-t ${RULE}`}>
                <EmptyState
                  icon={<CheckCircle2 />}
                  tone="success"
                  title="Nothing to fix"
                  description="Your CRM data looks right. New items show up here, with one reminder a day, when something needs correcting."
                  className="py-10"
                />
              </div>
            ) : (
              data.mine.map((g) => (
                <div key={g.checkKey}>
                  <div className={GROUP_HEAD}>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className={LOOK_LABEL}>{g.title}</h3>
                      <Badge variant="grey">{g.items.length}</Badge>
                    </div>
                    <p className={`mt-1 ${NOTE}`}>{g.howToFix}</p>
                  </div>
                  <ul>
                    {g.items.slice(0, MINE_PER_GROUP).map((item) => (
                      <ItemRow key={item.id} item={item} />
                    ))}
                  </ul>
                  {g.items.length > MINE_PER_GROUP && (
                    <p className={`px-[15px] pb-3 sm:px-[22px] ${NOTE}`}>
                      Showing the oldest {MINE_PER_GROUP} of {g.items.length}. Fix these first and the rest move up.
                    </p>
                  )}
                </div>
              ))
            )}
          </section>
        )}

        {/* ---- My team ---- */}
        {view === "team" && data.team && (
          <section aria-label="My team">
            <p className={`border-t ${RULE} px-[15px] py-3 sm:px-[22px] ${NOTE}`}>
              People who report to you. Amber items have been in their daily reminder for {TEAM_HIGHLIGHT_DAYS}+ days (you are told), red
              ones a week or more (in the 7 PM report). &ldquo;New&rdquo; means not reminded yet.
            </p>
            {data.team.length === 0 ? (
              <div className={`border-t ${RULE}`}>
                <EmptyState icon={<CheckCircle2 />} tone="success" title="Nothing to fix" description="Your team has nothing to fix right now." className="py-10" />
              </div>
            ) : (
              data.team.map((p) => (
                <div key={p.userId}>
                  <div className={`${GROUP_HEAD} flex flex-wrap items-center gap-2 pb-2`}>
                    <Face name={p.name} seed={p.userId} />
                    <h3 className={LOOK_LABEL}>{p.name}</h3>
                    <Badge variant="grey">{plural(p.items.length, "item", "items")}</Badge>
                    {p.escalated > 0 && <Badge variant="gold" dot>{`${p.escalated} reminded ${TEAM_HIGHLIGHT_DAYS}+ days`}</Badge>}
                    <span className="text-[12px] text-muted-foreground">oldest problem {ageText(p.oldestDays)}</span>
                  </div>
                  <ul>
                    {p.items.slice(0, TEAM_PER_PERSON).map((item) => (
                      <ItemRow key={item.id} item={item} showCheck />
                    ))}
                  </ul>
                  {p.items.length > TEAM_PER_PERSON && (
                    <p className={`px-[15px] pb-3 sm:px-[22px] ${NOTE}`}>
                      Showing the oldest {TEAM_PER_PERSON} of {p.items.length}.
                    </p>
                  )}
                </div>
              ))
            )}
          </section>
        )}

        {/* ---- Everyone ---- */}
        {view === "everyone" && data.everyone && (
          <section aria-label="Everyone">
            {data.everyone.length === 0 ? (
              <div className={`border-t ${RULE}`}>
                <EmptyState icon={<CheckCircle2 />} tone="success" title="Nobody has anything to fix" description="Every person's CRM data looks right today." className="py-10" />
              </div>
            ) : (
              <>
                <p className={`px-[15px] pb-3 sm:px-[22px] ${NOTE}`}>
                  {`${plural(everyoneOpen, "item", "items")} to fix across ${plural(data.everyone.length, "person", "people")}, oldest first.`}
                </p>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Person</TableHead>
                      <TableHead className="text-right">To fix</TableHead>
                      <TableHead>Longest reminded</TableHead>
                      <TableHead>Oldest problem</TableHead>
                      {everyoneChecks.map((k) => (
                        <TableHead key={k} className="text-right" title={fixCheckLabel(k).title}>
                          {fixCheckLabel(k).short}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.everyone.map((p) => {
                      const counts = new Map(p.perCheck.map((c) => [c.checkKey, c.count]));
                      return (
                        <TableRow key={p.userId}>
                          <TableCell>
                            <RowTitle lead={<Face name={p.name} seed={p.userId} />}>{p.name}</RowTitle>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            <b>{p.open}</b>
                          </TableCell>
                          <TableCell>
                            <ReminderPill days={p.maxRemindedDays} />
                          </TableCell>
                          <TableCell className="text-muted-foreground">{ageText(p.oldestDays)}</TableCell>
                          {everyoneChecks.map((k) => (
                            <TableCell key={k} className="text-right tabular-nums">
                              {counts.get(k) ?? <span className="text-muted-foreground">–</span>}
                            </TableCell>
                          ))}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </>
            )}
          </section>
        )}

        {/* ---- Marked "This is correct" ---- */}
        {view === "correct" && data.dismissedScope && (
          <section aria-label="Marked correct">
            <p className={`px-[15px] pb-3 sm:px-[22px] ${NOTE}`}>
              {data.dismissed.length === 0
                ? data.dismissedScope === "all"
                  ? "Nobody has marked anything as correct yet."
                  : "Nobody in your team has marked anything as correct yet."
                : data.dismissedScope === "all"
                  ? "Every item someone said needs no fix, with their reason. Newest first."
                  : "Items your team said need no fix, with their reason. Newest first."}
            </p>
            {data.dismissed.length > 0 && (
              <ul className={`border-t ${RULE}`}>
                {data.dismissed.map((d) => (
                  <li key={d.id} className={`border-t ${RULE} px-[15px] py-3.5 first:border-t-0 sm:px-[22px]`}>
                    <p className="text-[12px] text-muted-foreground">{d.title}</p>
                    <p className="break-words text-[13.7px]">
                      <Link href={d.href} className="font-[620] text-primary hover:underline">
                        {d.label}
                      </Link>
                      {d.nowFixed && (
                        <Badge variant="teal" dot className="ml-2 align-middle">
                          Now fixed
                        </Badge>
                      )}
                    </p>
                    <p className="mt-1 break-words text-[13px] text-foreground/85">&ldquo;{d.reason}&rdquo;</p>
                    <p className="mt-0.5 text-[12px] text-muted-foreground">
                      {d.byName === d.ownerName ? d.byName : `${d.byName} (for ${d.ownerName})`} · {WHEN.format(d.dismissedAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </SectionCard>
    </div>
  );
}
