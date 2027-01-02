"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, CalendarDays, Ellipsis, LayoutDashboard, LayoutGrid, MoonStar, Sun, Sunrise, TrendingUp, Trophy, Wallet } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import type { DashboardFullData } from "@/actions/dashboard-full.actions";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { HubActionSpec } from "@/components/ui/quick-actions";
import { IconChip } from "@/components/ui/icon-chip";
import { MODULES, resolveModule } from "@/config/modules";
import type { CollectionsData } from "@/lib/finance/collections.server";
import type { MarginSummary } from "@/lib/finance/sales-margin";
import { cn } from "@/lib/utils";
import type { Racer } from "@/lib/crm/sales-race";
import { sideGoal, type TargetHeroData } from "@/lib/crm/target-hero";
import { AttentionList, openingRows, type AttentionData } from "./attention-list";
import { EventsCard, HallGrid, useEventDay, WeekStrip } from "./events-panel";
import { KpiCards } from "./kpi-cards";
import { leadsHref, type DashboardLinks } from "./links";
import { OverdueCard, ProofsCard } from "./money-lists";
import { FOCUS, OUTLINE_BUTTON } from "./parts";
import { RaceMini } from "./race-mini";
import { EventTypesCard, PipelineCard, TrendCard } from "./sales-charts";
import type { TargetSummary } from "./target-card";
import { TargetHero } from "./target-hero";
import { TargetTrendCard } from "./target-trend-card";
import { UpNextCard } from "./up-next-card";

// ============================================================
// The team dashboard, in five tabs (owner's option A, 31 Dec 2026). Overview
// answers "where are we, and what needs me"; everything slower sits one tab
// away under its own name instead of further down one long page.
//
// Overview follows the owner's Targets design (2 Jan 2027): the month's target
// for the company, a salesperson or a venue, the company's figures, then the
// Combined layout's cards: the next thing to do, sold and collected, the work
// queue, the race's first three and the day's schedule.
//
// The open tab is in the address (?tab=sales), so Back returns to it and it can
// be sent to someone. A tab this person has nothing in is not shown.
// ============================================================

export const TAB_KEYS = ["overview", "sales", "events", "finance", "team"] as const;
export type TabKey = (typeof TAB_KEYS)[number];

interface TabSpec {
  key: TabKey;
  label: string;
  /** On a phone and a tablet. */
  short: string;
  title: string;
  /** The page's main button here: the first of these this person has. */
  action: string;
  /** What "All sections" lists: [element id, name]. */
  sections: [string, string][];
}

interface Props {
  data: DashboardFullData;
  /** The hub's shortcuts, already filtered on the server with visibleActions(). */
  quickActions: readonly HubActionSpec[];
  canOpen: DashboardLinks;
  /** null = this person sees no collections. */
  collections: CollectionsData | null;
  /** Only when there is no target card to carry it. */
  margin: MarginSummary | null;
  attention: AttentionData;
  /** The target card; null = this person may not open leads, or it could not be read. */
  hero: TargetHeroData | null;
  /** null = no target to show. */
  target: TargetSummary | null;
  /** The game plan, who needs a push, and a salesperson's own "Close today". */
  sales: React.ReactNode;
  /** The Collections figures. */
  money: React.ReactNode;
  /** Sales tools, the race, quests, wins, records, closures and Velos. */
  team: React.ReactNode;
  teamSections: [string, string][];
  /** The month's race, ranked; empty = this person sees no race. */
  racers: readonly Racer[];
  children?: React.ReactNode;
}

const IST_HOUR = new Intl.DateTimeFormat("en-IN", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" });
/** The greeting for the hour in India, from the page's own time so server and browser agree. */
function greetingFor(asOf: string) {
  const hour = Number(IST_HOUR.format(new Date(asOf)));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

export function FullDashboardView({ data, quickActions, canOpen, collections, margin, attention, hero, target, sales, money, team, teamSections, racers, children }: Props) {
  // "Up next" walks the list the work queue opens on.
  const upNext = React.useMemo(() => openingRows(attention), [attention]);
  const hasQueue = upNext.lists > 0;
  const hasRace = !!team && (racers.length > 0 || data.velosLeaderboard.length > 0);
  const eventDay = useEventDay(data);
  // The sales target sits in the card below only while the one on top counts margin; never twice.
  const heroOnSales = !!hero && sideGoal(target?.team ?? hero.manager ? hero.company : (hero.people.find((p) => p.id === hero.viewerId) ?? hero.company)).kind === "sales";
  const belowTarget = heroOnSales ? null : target;
  // A role that may not see hall bookings gets no hall rows from the server.
  const showHalls = data.hallOccupancy.length > 0;
  const tabs: TabSpec[] = [
    {
      key: "overview",
      label: "Overview",
      short: "Overview",
      title: `${greetingFor(data.asOf)}, ${data.user.name.trim().split(/\s+/)[0]}`,
      action: "/leads/new",
      sections: [...(hero ? ([["mission", `${hero.month} target`]] as [string, string][]) : []), ["figures", "Company overview"], ...(hasQueue ? ([["upnext", "Up next"]] as [string, string][]) : []), ["target", belowTarget ? "Gross sales target" : "Sold and collected"], ["attention", "Work queue"], ...(hasRace ? ([["race-mini", "Team race"]] as [string, string][]) : []), ["events", "Schedule"]],
    },
    { key: "sales", label: "Sales", short: "Sales", title: "Sales overview", action: "/leads/new", sections: [...(sales ? ([["plan", "Game plan"]] as [string, string][]) : []), ["pipeline", "Lead pipeline"], ["event-types", "Sold by event type"]] },
    { key: "events", label: "Events & halls", short: "Events", title: "Events & halls", action: "/site-visits", sections: [["week", "The week"], ["events", "Events of the day"], ...(showHalls ? ([["halls", "Hall occupancy"]] as [string, string][]) : [])] },
    {
      key: "finance",
      label: "Finance",
      short: "Finance",
      title: "Finance",
      action: "/payments",
      sections: [...(money ? ([["collections", "Collections"]] as [string, string][]) : []), ["trend", "Sold and collected"], ...(collections ? ([["overdue", "Overdue payments"]] as [string, string][]) : []), ["proofs", "Payment proofs"]],
    },
    ...(team ? [{ key: "team" as const, label: "Team & rewards", short: "Team", title: "Team & rewards", action: "/leads/new", sections: teamSections }] : []),
  ];
  // The address is the one record of the open tab, so Back, a menu link and a
  // refresh all agree with what is on screen.
  const wanted = useSearchParams().get("tab");
  const current = tabs.find((t) => t.key === wanted) ?? tabs[0]!;
  const tab = current.key;

  // Where to land after a jump, once the tab holding it is on screen.
  const jumpTo = React.useRef<string | null>(null);
  const land = () => {
    const id = jumpTo.current;
    jumpTo.current = null;
    // A tab's content is drawn one step after the tab opens.
    if (id) requestAnimationFrame(() => scrollTo(id));
  };
  // "All sections" lands when its menu has closed instead: an open menu holds
  // the page still, and closing it takes the focus back.
  const picked = React.useRef<string | null>(null);
  const open = (key: TabKey, section?: string) => {
    jumpTo.current = section ?? null;
    if (key === tab) return land();
    const url = new URL(window.location.href);
    if (key === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", key);
    url.hash = "";
    window.history.replaceState(null, "", url);
  };
  React.useEffect(land, [tab]);

  const main = quickActions.find((a) => a.href === current.action) ?? quickActions.find((a) => a.primary);
  const DayIcon = DAY_ICON[greetingFor(data.asOf)] ?? Sun;
  const others = quickActions.filter((a) => a !== main);

  return (
    <TabsPrimitive.Root value={current.key} onValueChange={(v) => open(v as TabKey)} className="flex w-full min-w-0 flex-col gap-5">
      <div className="flex items-stretch justify-between gap-1 border-b sm:gap-2 border-border">
        <TabsPrimitive.List aria-label="Dashboard" className="-mb-px flex min-w-0 overflow-x-auto [scrollbar-width:none] sm:gap-5">
          {tabs.map((t) => (
            <TabsPrimitive.Trigger key={t.key} value={t.key} className="min-h-12 shrink-0 whitespace-nowrap rounded-t-lg border-b-[3px] border-transparent px-[7px] text-copy font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:bg-primary/8 data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:text-primary sm:px-1 xl:inline-flex xl:items-center xl:gap-2">
              <TabIcon tab={t.key} />
              <span className="hidden lg:inline">{t.label}</span>
              <span className="lg:hidden">{t.short}</span>
            </TabsPrimitive.Trigger>
          ))}
        </TabsPrimitive.List>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="All sections" className={`inline-flex min-h-11 min-w-9 shrink-0 items-center justify-center gap-2 rounded-lg px-1 text-body font-semibold text-muted-foreground hover:text-foreground ${FOCUS}`}>
            <LayoutGrid className="size-[18px]" aria-hidden />
            <span className="hidden lg:inline">All sections</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="max-h-[70dvh] w-64 overflow-y-auto md:w-[560px]"
            onCloseAutoFocus={(e) => {
              if (!picked.current) return;
              e.preventDefault();
              jumpTo.current = picked.current;
              picked.current = null;
              land();
            }}
          >
            <div className="md:columns-2 md:gap-2">
              {tabs.map((t) => (
                <DropdownMenuGroup key={t.key} className="mb-1.5 break-inside-avoid">
                  <DropdownMenuLabel className="text-detail font-semibold text-primary">{t.label}</DropdownMenuLabel>
                  {t.sections.map(([id, name]) => (
                    <DropdownMenuItem key={id} onSelect={() => {
                        picked.current = id;
                        open(t.key);
                      }} className="min-h-10 text-body">
                      {name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              ))}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* One row (owner's design): on a wide screen every shortcut is out, on a
          smaller one the main one is and the rest sit behind the dots. */}
      <div className="@container">
      <header className="flex items-end justify-between gap-x-2.5 gap-y-3 sm:flex-wrap sm:gap-x-4">
        <div className="min-w-0 max-sm:flex-1">
          <p className="flex items-center gap-1.5 text-detail font-bold uppercase tracking-[0.09em] text-muted-foreground max-sm:tracking-[0.04em]">
            <DayIcon className="size-4 shrink-0 text-gold" aria-hidden />
            <span className="truncate">{data.todayFormatted}</span>
          </p>
          <h1 className="large-title mt-1 text-[22px] leading-[1.15] text-foreground [overflow-wrap:anywhere] max-[379px]:text-[19px] sm:text-[34px] xl:text-[38px]">
            {current.title}
            {tab === "overview" && <span aria-hidden className="text-gold">.</span>}
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
          {main && <MainAction action={main} />}
          {others.map((a) => {
            const mod = resolveModule(a.module ?? a.href);
            const Icon = mod ? MODULES[mod].icon : ArrowUpRight;
            return (
              <Link key={a.href} href={a.href} title={a.hint} className={`${OUTLINE_BUTTON} !min-h-11 whitespace-nowrap shadow-sm @max-[1119px]:hidden`}>
                <Icon className={`size-[18px] ${ACTION_INK[a.href] ?? "text-primary"}`} aria-hidden />
                {a.label}
              </Link>
            );
          })}
          {others.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="Quick actions" className={`${OUTLINE_BUTTON} !min-h-11 w-11 justify-center px-0 @min-[1120px]:hidden`}>
                <Ellipsis className="size-5" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                {others.map((a) => {
                  const mod = resolveModule(a.module ?? a.href);
                  return (
                    <DropdownMenuItem key={a.href} asChild className="min-h-12 gap-3">
                      <Link href={a.href}>
                        {mod ? <IconChip icon={MODULES[mod].icon} hue={MODULES[mod].hue} size="sm" tone="solid" /> : <ArrowUpRight className="size-4" aria-hidden />}
                        <span className="flex min-w-0 flex-col">
                          <span className="text-body font-semibold">{a.label}</span>
                          {a.hint && <span className="text-detail text-muted-foreground">{a.hint}</span>}
                        </span>
                      </Link>
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>
      </div>

      <Panel value="overview">
        {hero && <TargetHero data={hero} chase={target?.chase ?? null} onRace={teamSections.some(([id]) => id === "race") ? () => open("team", "race") : undefined} />}
        <KpiCards data={data} collections={collections} margin={hero ? null : margin} canOpen={canOpen} />
        {/* On a phone, in the page's own order: up next, the queue, sold and collected, the race, the schedule. */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {hasQueue && (
            <div className="grid min-w-0 max-lg:order-1 lg:col-span-7">
              <UpNextCard className="h-full" rows={upNext.rows} total={upNext.total} viewerId={data.user.id} today={data.days.today} canOpenLeads={canOpen.leads} moreHref={canOpen.leads && attention.followups ? leadsHref({ due: "waiting", owner: attention.startWith }) : null} />
            </div>
          )}
          <div className={cn("grid min-w-0 max-lg:order-3", hasQueue ? "lg:col-span-5" : "lg:col-span-12")}>
            <TargetTrendCard className="h-full" target={belowTarget} data={data} canOpen={canOpen} onPlan={canOpen.leads && sales ? () => open("sales", "plan") : undefined} />
          </div>
          <div className="min-w-0 max-lg:order-2 lg:col-span-7">
            <AttentionList data={attention} viewerId={data.user.id} today={data.days.today} />
          </div>
          <div className="flex min-w-0 flex-col gap-5 max-lg:order-4 lg:col-span-5">
            {hasRace && <RaceMini racers={racers} velos={data.velosLeaderboard} viewerId={data.user.id} canOpen={canOpen} onStandings={() => open("team", teamSections.some(([id]) => id === "race") ? "race" : "velos")} />}
            <EventsCard value={eventDay} canOpen={canOpen} limit={3} title="Schedule" picker slots={quickActions.some((a) => a.href === "/availability")} className="flex-1" />
          </div>
        </div>
      </Panel>

      <Panel value="sales">
        {sales && <div id="plan" className="flex scroll-mt-24 flex-col gap-5">{sales}</div>}
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <PipelineCard data={data} canOpen={canOpen} />
          <EventTypesCard data={data} canOpen={canOpen} />
        </div>
      </Panel>

      <Panel value="events">
        <WeekStrip value={eventDay} />
        <div className={cn("grid grid-cols-1 gap-5", showHalls && "xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] xl:items-start")}>
          <EventsCard value={eventDay} canOpen={canOpen} limit={20} />
          {showHalls && <HallGrid value={eventDay} canOpen={canOpen} />}
        </div>
      </Panel>

      <Panel value="finance">
        {money && <div id="collections" className="scroll-mt-24">{money}</div>}
        <TrendCard data={data} canOpen={canOpen} />
        <div className={cn("grid grid-cols-1 gap-5", collections && "xl:grid-cols-2")}>
          {collections && <OverdueCard collections={collections} />}
          <ProofsCard proofs={data.pendingPaymentProofs} canOpen={canOpen.payments} />
        </div>
      </Panel>

      {team && <Panel value="team">{team}</Panel>}
      {children}
    </TabsPrimitive.Root>
  );
}

function scrollTo(id: string) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const section = document.getElementById(id);
  if (!section) return;
  // The keyboard and a screen reader go there too.
  section.tabIndex = -1;
  section.focus({ preventScroll: true });
  section.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
}

function Panel({ value, children }: { value: TabKey; children: React.ReactNode }) {
  return (
    <TabsPrimitive.Content value={value} className={cn("flex min-w-0 flex-col gap-5 rounded-[22px] data-[state=inactive]:hidden", FOCUS)}>
      {children}
    </TabsPrimitive.Content>
  );
}

/** Each shortcut's own colour, as in the design. */
const ACTION_INK: Readonly<Record<string, string>> = {
  "/quotations/new": "text-violet-600 dark:text-violet-300",
  "/payments": "text-emerald-600 dark:text-emerald-300",
  "/site-visits": "text-orange-600 dark:text-orange-300",
  "/availability": "text-blue-600 dark:text-blue-300",
};
const DAY_ICON: Readonly<Record<string, typeof Sun>> = { "Good morning": Sunrise, "Good afternoon": Sun, "Good evening": MoonStar };
const TAB_ICON = { overview: LayoutDashboard, sales: TrendingUp, events: CalendarDays, finance: Wallet, team: Trophy } as const;

/** A tab's glyph, from a wide laptop up: below that the five names need the row to themselves. */
function TabIcon({ tab }: { tab: keyof typeof TAB_ICON }) {
  const Icon = TAB_ICON[tab];
  return <Icon className="hidden size-[17px] shrink-0 xl:block" aria-hidden />;
}

function MainAction({ action }: { action: HubActionSpec }) {
  const mod = resolveModule(action.module ?? action.href);
  const Icon = mod ? MODULES[mod].icon : ArrowUpRight;
  return (
    <Link href={action.href} className={`inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-xl bg-primary px-3 text-body font-semibold max-sm:gap-1.5 text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 sm:px-5 ${FOCUS} focus-visible:ring-offset-2`}>
      <Icon className="size-[18px]" aria-hidden />
      {action.label}
    </Link>
  );
}
