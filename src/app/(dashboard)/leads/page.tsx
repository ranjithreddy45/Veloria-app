import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, Sparkles as SparklesIcon, FilterX as FilterXIcon } from "lucide-react";

import { getTestLeadsCount, getUnassignedLeadsCount } from "@/actions/lead.actions";
import { getLeadQueue } from "@/actions/lead-queue.actions";
import { getVenues } from "@/actions/booking.actions";
import { auth } from "@/../auth";
import { cookies } from "next/headers";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { LEAD_VIEW_COOKIE, openingLeadView, rememberedLeadView } from "@/lib/crm/lead-view-memory";
import { venueScopeFor, SCOPED_USERS_SEE_ALL_LEADS } from "@/lib/crm-venue/scope";
import { prisma } from "@/lib/prisma";
import { isVenueScopedRole } from "@/lib/roles";
import { clampVenueFilter } from "@/lib/crm-venue-leads/guards";
import { hasPermission } from "@/lib/permissions";
import { visibleActions } from "@/lib/permission-claims";
import { PageHeader } from "@/components/layout/page-header";
import { QuickActions, type QuickActionSpec } from "@/components/ui/quick-actions";
import { HelpHint } from "@/components/layout/help-hint";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { salesTeamLabel } from "@/lib/crm/sales-team";
import { QUEUE_FILTER_KEYS, type RawParams } from "@/lib/crm/lead-queue-params";
import { LeadsQueue } from "./_components/queue/leads-queue";
import { LeadsStatStrip } from "./_components/leads-stat-strip";
import { WorkStrip } from "./_components/work-strip";
import { LeadsMoreMenu } from "./_components/leads-more-menu";
import { getStrandedLeads } from "@/actions/stranded-leads.actions";
import { StrandedLeadsBanner } from "./_components/stranded-leads-banner";

export const metadata: Metadata = { title: "Leads" };
// Filters live in the URL, so this page always renders per-request.
export const dynamic = "force-dynamic";

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

// ============================================================
// Leads List Page
// ============================================================

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<RawParams>;
}) {
  const sp = await searchParams;
  const session = await auth();
  // CRM venue scope: since 16 Dec 2026 a Customer Relationship Manager has
  // full access to leads, so the ?venue filter (and its dropdown) covers every
  // venue for them too. Narrowing CRMs back is one switch in crm-venue/where.ts.
  const venueScope = await venueScopeFor(session?.user);
  // Every value is checked again on the server, including `scope`, which falls
  // back to "mine" unless the viewer really holds the manager permission.
  const filtered: RawParams =
    venueScope.scoped && !SCOPED_USERS_SEE_ALL_LEADS
      ? { ...sp, venue: clampVenueFilter(venueScope, first(sp.venue)) }
      : sp;
  // Focus and Agenda sit behind a switch (off = List and Board only). An
  // address that names no view opens on the one this person used last.
  const moreViews = await isHrOpsFlagOn("leads_views").catch(() => false);
  const remembered = rememberedLeadView((await cookies()).get(LEAD_VIEW_COOKIE)?.value, session?.user?.id);
  const raw: RawParams = first(sp.layout)
    ? filtered
    : { ...filtered, layout: openingLeadView(remembered, { show: !!first(sp.show), moreViews }) };

  const [queueResult, testCountResult, unassignedResult, venuesResult, stranded] = await Promise.all([
    getLeadQueue(raw),
    getTestLeadsCount(),
    getUnassignedLeadsCount(),
    venueScope.scoped && SCOPED_USERS_SEE_ALL_LEADS
      ? prisma.venue
          .findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } })
          .then((data) => ({ success: true as const, data }))
      : getVenues({ activeOnly: true }),
    // Leads still owned by deactivated staff (leads:assign only; fails closed).
    getStrandedLeads(),
  ]);
  // A failed read must not look like an empty list: the error screen says so and offers a retry.
  if (!queueResult.success) throw new Error(queueResult.error);
  const queue = queueResult.data;
  const unassignedCount = unassignedResult.success ? unassignedResult.count : 0;
  const venues = venuesResult.success
    ? venuesResult.data.map((v) => ({ id: v.id, name: v.name }))
    : [];
  const canDeleteLeads = hasPermission(session?.user?.role ?? "", "leads:delete");
  const testLeadCount = testCountResult.success ? testCountResult.count : 0;

  // Scope and permission are what the server resolved, not what the address asked for.
  const { canViewAll, manages, scope, viewerTeam, teamFilter } = queue;
  const asked = (...keys: string[]) => keys.some((k) => !!first(sp[k]));
  const filtersActive = asked(...QUEUE_FILTER_KEYS);
  const { total: totalLeads, pipelineValue } = queue.stats;

  // An empty list says whether there are leads elsewhere. "No leads" beside a
  // full pipeline reads as a broken app, and filters that match only other
  // people's leads read as broken filters.
  const askElsewhere = totalLeads === 0 && scope === "mine" && canViewAll;
  const elsewhere = askElsewhere ? await getLeadQueue(filtersActive ? { ...raw, scope: "all" } : { scope: "all" }) : null;
  const elsewhereTotal = elsewhere?.success ? elsewhere.data.total : 0;
  const matchesInAllScope = filtersActive ? elsewhereTotal : 0;
  const orgLeadTotal = filtersActive ? 0 : elsewhereTotal;

  // The header's action cluster: the page's create action and Import, each
  // shown only to someone who holds what the destination enforces (/leads/new
  // saves through createLead, /leads/import checks leads:create itself).
  // Two checks, because the two sides use different rules: middleware lets
  // the click through under the override-aware rule (visibleActions), and
  // createLead and /leads/import then re-check leads:create against the
  // static role matrix (`when`). A role granted leads:create only through an
  // override would otherwise see a pill that ends on /not-authorized or a
  // form that fails on save. Pipeline and Contacts are sidebar destinations,
  // not actions, so they are not repeated here. The maintenance tools live
  // in the More menu.
  const staticLeadsCreate = hasPermission(session?.user?.role ?? "", "leads:create");
  const actions = visibleActions<QuickActionSpec>(session, [
    {
      href: "/leads/new",
      label: "New lead",
      hint: "Add an enquiry",
      primary: true,
      permission: "leads:create",
      when: staticLeadsCreate,
    },
    {
      href: "/leads/import",
      label: "Import",
      hint: "Upload a CSV",
      permission: "leads:create",
      when: staticLeadsCreate,
      // On a phone Import sits in the More menu (LeadsMoreMenu canImport).
      foldOnPhone: true,
    },
  ]);
  // The empty states offer "New lead" under exactly the same decision as the
  // pill, so the two can never disagree.
  const canCreateLeads = actions.some((a) => a.href === "/leads/new");
  const canImportLeads = actions.some((a) => a.href === "/leads/import");

  const fmtCurrency = (n: number) => {
    if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)} Cr`;
    if (n >= 100000) return `₹${(n / 100000).toFixed(1)} L`;
    if (n >= 1000) return `₹${(n / 1000).toFixed(0)} K`;
    return `₹${n.toLocaleString("en-IN")}`;
  };

  return (
    // space-y-4 (was 6) and a tighter inner rhythm below: together with the
    // compact KPI strip and the merged toolbar rows, the first lead row now
    // lands on the first screen of a laptop. A phone gets a tighter top still.
    <div className="space-y-2 sm:space-y-4">
      <PageHeader
        title="Leads"
        // Phone: the actions sit beside the title (Import folds into More there),
        // so the first leads are on the first screen. They wrap below if they do not fit.
        className="max-sm:flex-row max-sm:flex-wrap max-sm:items-end max-sm:justify-between max-sm:gap-x-3 max-sm:gap-y-2"
        help={
          <HelpHint title="What is a Lead?">
            <p>
              A <strong>Lead</strong> is a specific <em>enquiry</em> — one event
              someone is asking about (e.g. &ldquo;Dec wedding, 300 guests&rdquo;).
              It carries the event date, guest count, budget, a score, and a
              status from New → Won/Lost.
            </p>
            <p>
              Every Lead is attached to a <strong>Contact</strong> (the person).
              One contact can have many leads over time. When a Lead gets
              serious, you convert it into a <strong>Deal</strong> in the
              pipeline.
            </p>
            <p className="text-foreground/70">
              Rule of thumb: <em>the person</em> → Contact; <em>what they want
              right now</em> → Lead.
            </p>
          </HelpHint>
        }
        eyebrow={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {/* Phone: the count alone. The pipeline value is in the figures under the list. */}
            <span className="max-sm:hidden">CRM · Pipeline</span>
            <span className="h-3 w-px bg-border max-sm:hidden" />
            <span className="text-foreground/80">
              <span className="font-semibold numeric">{totalLeads}</span>{" "}
              {scope === "team"
                ? `in the ${salesTeamLabel(viewerTeam)} team`
                : scope === "all"
                  ? "total"
                  : scope === "unassigned"
                    ? "awaiting an owner"
                    : "assigned to you"}
              {teamFilter && (teamFilter === "UNSORTED" ? " · Unsorted" : ` · ${salesTeamLabel(teamFilter)} team`)}
            </span>
            {pipelineValue > 0 && (
              <>
                <span className="h-3 w-px bg-border max-sm:hidden" />
                <span className="text-foreground/80 max-sm:hidden">
                  <span className="font-semibold numeric">{fmtCurrency(pipelineValue)}</span> pipeline value
                </span>
              </>
            )}
          </div>
        }
        actions={
          <QuickActions
            actions={actions}
            more={
              <LeadsMoreMenu
                canViewAll={manages}
                canDeleteLeads={canDeleteLeads}
                testLeadCount={testLeadCount}
                canImport={canImportLeads}
              />
            }
          />
        }
      />
      <div className="animate-rise-in animate-stagger-1 flex flex-col gap-3">
        {stranded.success && stranded.data.owners.length > 0 && (
          <div className="order-last md:order-none">
            <StrandedLeadsBanner owners={stranded.data.owners} destinations={stranded.data.destinations} />
          </div>
        )}
        <LeadsQueue
          data={queue}
          moreViews={moreViews}
          unassignedCount={unassignedCount}
          bar={{
            canViewAll,
            manages,
            scope,
            viewerTeam,
            isVenueViewer: isVenueScopedRole(session?.user?.role),
            teamFilter,
            venues,
            occasions: queue.occasionOptions,
          }}
          numbers={
            <div className="space-y-2">
              <LeadsStatStrip
                stats={queue.stats}
                dates={asked("wonFrom", "wonTo") ? "closed" : asked("createdFrom", "createdTo") ? "came" : undefined}
                onlySome={asked("wonFrom", "wonTo", "soldFrom", "soldTo", "status")}
              />
              <WorkStrip />
            </div>
          }
          empty={
            <div className="rounded-[22px] border border-dashed bg-card/40">
              {filtersActive ? (
                <EmptyState
                  icon={<FilterXIcon className="size-6" />}
                  title={
                    matchesInAllScope > 0
                      ? `${matchesInAllScope} lead${matchesInAllScope === 1 ? "" : "s"} match — just not yours`
                      : "No leads match these filters"
                  }
                  description={
                    matchesInAllScope > 0
                      ? `Your filters are working. ${matchesInAllScope === 1 ? "That lead is" : "Those leads are"} assigned to someone else, and this list is showing only your own book.`
                      : scope === "mine" && canViewAll
                        ? "Nothing in your own book matches this period or status. Widen the dates, clear the filters — or switch to All leads."
                        : scope === "mine"
                          ? "Nothing assigned to you matches this period or status. Try widening the dates or clearing the filters."
                          : "No leads match this period or status. Try widening the dates or clearing the filters."
                  }
                  action={
                    matchesInAllScope > 0 ? (
                      // KEEPS the filters and only widens the scope — the whole
                      // point is to show the rows they already asked for.
                      <Button asChild>
                        <Link
                          href={`/leads?${new URLSearchParams({
                            ...Object.fromEntries(
                              QUEUE_FILTER_KEYS.flatMap((k) => {
                                const v = first(sp[k]);
                                return v ? [[k, v] as [string, string]] : [];
                              }),
                            ),
                            ...(teamFilter ? { team: teamFilter } : {}),
                            scope: "all",
                          }).toString()}`}
                        >
                          Show all {matchesInAllScope} with these filters
                        </Link>
                      </Button>
                    ) : undefined
                  }
                />
              ) : scope === "mine" ? (
                // An empty state must describe the SYSTEM, not just this query.
                // "No leads assigned to you" next to a pipeline holding 41 leads
                // reads as "the app is broken" — and the primary action was
                // "New lead", pushing you to create a 42nd rather than look at
                // the 41 that already exist. When there ARE leads elsewhere, say
                // the number and make viewing them the primary action.
                <EmptyState
                  icon={<SparklesIcon className="size-6" />}
                  title={
                    canViewAll && orgLeadTotal > 0
                      ? "None of these are yours yet"
                      : "No leads assigned to you"
                  }
                  description={
                    canViewAll && orgLeadTotal > 0
                      ? `Nothing is assigned to you right now, but there ${orgLeadTotal === 1 ? "is" : "are"} ${orgLeadTotal} lead${orgLeadTotal === 1 ? "" : "s"} in the pipeline${unassignedCount > 0 ? `, ${unassignedCount} of them unassigned` : ""}.`
                      : canCreateLeads
                        ? "Leads land here once they're assigned to you. Create one yourself, or ask your manager to route enquiries your way."
                        : "Leads land here once they're assigned to you. Ask your manager to route enquiries your way."
                  }
                  action={
                    // Nothing to offer a viewer who can neither create leads nor
                    // see the whole book, so no empty button row.
                    canViewAll || canCreateLeads ? (
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        {canViewAll && orgLeadTotal > 0 ? (
                          <>
                            <Button asChild>
                              <Link href="/leads?scope=all">
                                View all {orgLeadTotal} leads
                              </Link>
                            </Button>
                            {unassignedCount > 0 && (
                              <Button variant="outline" asChild>
                                <Link href="/leads?scope=unassigned">
                                  Route {unassignedCount} unassigned
                                </Link>
                              </Button>
                            )}
                          </>
                        ) : (
                          <>
                            {canCreateLeads && (
                              <Button asChild>
                                <Link href="/leads/new">
                                  <PlusIcon className="size-3.5" strokeWidth={2.5} />
                                  New lead
                                </Link>
                              </Button>
                            )}
                            {canViewAll && (
                              <Button variant="outline" asChild>
                                <Link href="/leads?scope=all">View all leads</Link>
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    ) : undefined
                  }
                />
              ) : scope === "team" ? (
                <EmptyState
                  icon={<SparklesIcon className="size-6" />}
                  title={`No leads in the ${salesTeamLabel(viewerTeam)} team yet`}
                  description="New enquiries for your team land here as they arrive, sorted by event type."
                />
              ) : scope === "unassigned" ? (
                <EmptyState
                  icon={<SparklesIcon className="size-6" />}
                  title="Inbox zero — every lead has an owner"
                  description="No leads are waiting to be routed. New enquiries are auto-assigned on arrival; anything that ever lands without an owner will show up here."
                  action={
                    <Button variant="outline" asChild>
                      <Link href="/leads">Back to My leads</Link>
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  icon={<SparklesIcon className="size-6" />}
                  title="No enquiries yet"
                  description={
                    canCreateLeads
                      ? "Every event opportunity starts here. Add your first lead — or import a list — to begin tracking and qualifying enquiries from first contact to close."
                      : "Every event opportunity starts here. Once enquiries come in, they're tracked and qualified on this page from first contact to close."
                  }
                  action={
                    canCreateLeads ? (
                      <Button asChild>
                        <Link href="/leads/new">
                          <PlusIcon className="size-3.5" strokeWidth={2.5} />
                          New lead
                        </Link>
                      </Button>
                    ) : undefined
                  }
                />
              )}
            </div>
          }
        />
      </div>
    </div>
  );
}
