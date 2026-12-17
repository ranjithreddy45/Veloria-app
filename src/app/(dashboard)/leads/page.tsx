import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, Sparkles as SparklesIcon, FilterX as FilterXIcon } from "lucide-react";

import { getLeads, getLeadOccasionOptions, getLeadStats, getTestLeadsCount, getUnassignedLeadsCount, type LeadListFilters } from "@/actions/lead.actions";
import { getVenues } from "@/actions/booking.actions";
import { auth } from "@/../auth";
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
import { LeadsViews } from "./_components/leads-views";
import { LeadsFilterBar } from "./_components/leads-filter-bar";
import { WorkStrip } from "./_components/work-strip";
import { LeadsMoreMenu } from "./_components/leads-more-menu";
import { getStrandedLeads } from "@/actions/stranded-leads.actions";
import { StrandedLeadsBanner } from "./_components/stranded-leads-banner";

export const metadata: Metadata = { title: "Leads" };
// Filters live in the URL, so this page always renders per-request.
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

// ============================================================
// Leads List Page
// ============================================================

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const session = await auth();
  // CRM venue scope: since 16 Dec 2026 a Customer Relationship Manager has
  // full access to leads, so the ?venue filter (and its dropdown) covers every
  // venue for them too. Narrowing CRMs back is one switch in crm-venue/where.ts.
  const venueScope = await venueScopeFor(session?.user);
  const rawVenue = first(sp.venue);

  // Filter/scope input straight from the URL. Every value is re-validated
  // server-side in getLeads — including `scope`, which is downgraded to "mine"
  // unless the viewer actually holds the manager permission.
  const rawScope = first(sp.scope);
  const filters: LeadListFilters = {
    // No scope in the URL → the server picks the default ("team" for a rep in
    // a sales team, "mine" otherwise).
    scope:
      rawScope === "all" || rawScope === "unassigned" || rawScope === "team" || rawScope === "mine"
        ? rawScope
        : undefined,
    // A manager's team switcher (WEDDING / CORPORATE / SOCIAL / UNSORTED).
    team: first(sp.team),
    status: first(sp.status),
    venueId: venueScope.scoped && !SCOPED_USERS_SEE_ALL_LEADS ? clampVenueFilter(venueScope, rawVenue) : rawVenue,
    area: first(sp.area),
    quality: first(sp.quality),
    eventFrom: first(sp.eventFrom),
    eventTo: first(sp.eventTo),
    createdFrom: first(sp.createdFrom),
    createdTo: first(sp.createdTo),
    // Marketing channel. Pair it with createdFrom/createdTo to reconcile a
    // month against what an ad platform reports (e.g. Google Ads' August count).
    enquirySource: first(sp.channel),
    occasion: first(sp.occasion),
    due: first(sp.due),
  };

  // Ceiling lets the client-side table page through records without the
  // default-50 cutoff, while keeping the payload far lighter than 1000.
  const [result, statsResult, orgStatsResult, testCountResult, unassignedResult, venuesResult, occasionsResult, stranded] =
    await Promise.all([
      // Default = the to-do order (lib/crm/lead-worklist). `?sort=cold` is
      // least-recently-touched first; `?sort=score` the old hot-lead order;
      // `?sort=recent` newest first.
      getLeads({
        ...filters,
        limit: 50_000,
        sort: (["cold", "score", "recent"] as const).find((k) => k === first(sp.sort)),
      }),
      getLeadStats(filters),
      // Unscoped count, so an empty "My leads" can tell the truth about whether
      // the PIPELINE is empty or merely this person's slice of it. getLeadStats
      // is scoped to the same filters, so on its own it always reports 0 here —
      // which is exactly how the page ended up claiming there were no leads
      // while 41 sat in the database.
      getLeadStats({ scope: "all" }),
      getTestLeadsCount(),
      getUnassignedLeadsCount(),
      venueScope.scoped && SCOPED_USERS_SEE_ALL_LEADS
        ? prisma.venue
            .findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } })
            .then((data) => ({ success: true as const, data }))
        : getVenues({ activeOnly: true }),
      getLeadOccasionOptions(filters),
      // Leads still owned by deactivated staff (leads:assign only; fails closed).
      getStrandedLeads(),
    ]);
  const unassignedCount = unassignedResult.success ? unassignedResult.count : 0;
  const orgLeadTotal = orgStatsResult.success ? orgStatsResult.data.total : 0;
  const venues = venuesResult.success
    ? venuesResult.data.map((v) => ({ id: v.id, name: v.name }))
    : [];
  const leads = result.success ? result.data.data : [];
  const canDeleteLeads = hasPermission(session?.user?.role ?? "", "leads:delete");
  const testLeadCount = testCountResult.success ? testCountResult.count : 0;

  // Scope/permission are whatever the SERVER resolved, not what the URL asked for.
  const canViewAll = result.success ? result.data.canViewAll : false;
  const scope = result.success ? result.data.scope : "mine";
  const viewerTeam = result.success ? result.data.viewerTeam : null;
  const teamFilter = result.success ? result.data.teamFilter : null;
  const statusFilter = first(sp.status);
  const scopeIsMine = scope === "mine";
  const filtersActive = Boolean(
    statusFilter ||
      filters.venueId ||
      filters.area ||
      filters.quality ||
      filters.eventFrom ||
      filters.eventTo ||
      filters.createdFrom ||
      filters.createdTo ||
      filters.enquirySource ||
      filters.occasion ||
      filters.due
  );

  // KPIs come from a dedicated DB aggregate, NOT the paginated rows above —
  // otherwise both counts would silently undercount past the 500-row ceiling.
  // The aggregate takes the SAME scope + filters as the list, so the header can
  // never claim a total the rows below don't cover. total = active leads in
  // scope; pipelineValue = Σ estimatedValue over open statuses (excludes
  // Won/Lost), matching the Pipeline value definition (S-1).
  // WOULD THESE FILTERS MATCH ANYTHING OUTSIDE MY OWN BOOK?
  //
  // The list defaults to "My leads". Set a date range while nothing is
  // assigned to you and you get an empty table — which reads as "the date
  // filter is broken", not "these leads belong to someone else". The filter
  // was working the whole time; the scope was hiding the answer.
  //
  // Only asked when it can change what we say: manager, own scope, no rows,
  // and a filter actually applied.
  const shouldOfferWiderScope =
    scopeIsMine && canViewAll && leads.length === 0 && filtersActive;
  const matchesInAllScope = shouldOfferWiderScope
    ? await getLeadStats({ ...filters, scope: "all" }).then((r) => (r.success ? r.data.total : 0))
    : 0;

  const totalLeads = statsResult.success ? statsResult.data.total : leads.length;
  const pipelineValue = statsResult.success ? statsResult.data.pipelineValue : 0;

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
    },
  ]);
  // The empty states offer "New lead" under exactly the same decision as the
  // pill, so the two can never disagree.
  const canCreateLeads = actions.some((a) => a.href === "/leads/new");

  const fmtCurrency = (n: number) => {
    if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)} Cr`;
    if (n >= 100000) return `₹${(n / 100000).toFixed(1)} L`;
    if (n >= 1000) return `₹${(n / 1000).toFixed(0)} K`;
    return `₹${n.toLocaleString("en-IN")}`;
  };

  // The scope / team / Filters bar. Handed to LeadsViews so it shares one row
  // with the List/Board switch, and so it stays mounted at the same spot
  // whether or not the filters match anything.
  const filterBar = (
    <LeadsFilterBar
      canViewAll={canViewAll}
      scope={scope}
      viewerTeam={viewerTeam}
      isVenueViewer={isVenueScopedRole(session?.user?.role)}
      teamFilter={teamFilter}
      venues={venues}
      unassignedCount={unassignedCount}
      occasions={occasionsResult.success ? occasionsResult.data : []}
    />
  );

  return (
    // space-y-4 (was 6) and a tighter inner rhythm below: together with the
    // compact KPI strip and the merged toolbar rows, the first lead row now
    // lands on the first screen of a laptop.
    <div className="space-y-4">
      <PageHeader
        title="Leads"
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
            <span>CRM · Pipeline</span>
            <span className="h-3 w-px bg-border" />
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
                <span className="h-3 w-px bg-border" />
                <span className="text-foreground/80">
                  <span className="font-semibold numeric">{fmtCurrency(pipelineValue)}</span> pipeline value
                </span>
              </>
            )}
          </div>
        }
        description="Track and qualify every inbound opportunity — from first contact to close."
        actions={
          <QuickActions
            actions={actions}
            more={
              <LeadsMoreMenu
                canViewAll={canViewAll}
                canDeleteLeads={canDeleteLeads}
                testLeadCount={testLeadCount}
              />
            }
          />
        }
      />
      {/* The filter bar renders even on an empty result — otherwise a filter that
          matches nothing would hide the only control that can clear it. */}
      <div className="animate-rise-in animate-stagger-1 space-y-3">
        {/* Standing + next actions, above the filters: the first thing a rep sees
          on the page they live on, rather than eleven pages away. */}
        <WorkStrip />

        {stranded.success && stranded.data.owners.length > 0 && (
          <StrandedLeadsBanner owners={stranded.data.owners} destinations={stranded.data.destinations} />
        )}

        {/* KPI strip is rendered inside LeadsTable (co-located with its status
            tabs + facets) so it must NOT be duplicated here. LeadsViews wraps
            the List (table) + Board (kanban) switcher, and puts the filter bar
            on the same row as that switcher.
            `statusFiltered` hides the table's client-side status tabs when the
            SERVER already narrowed to one status — otherwise every other tab
            would read 0 and click through to an empty list. */}
        <LeadsViews
          data={leads}
          statusFiltered={Boolean(statusFilter)}
          toolbar={filterBar}
          notice={
            /*
              A cap that does not announce itself reads as "this is all of it".
              That is precisely how 141 leads came to be reported in the header
              while the board showed 100 — and, because the default sort is
              score-descending, the 41 it hid were the lowest-scoring ones:
              new, unworked enquiries. The ceiling now sits above what this page
              requests, so this should never fire; it is here so that if it ever
              does, the screen says so instead of quietly lying.
            */
            leads.length > 0 && leads.length < totalLeads ? (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-foreground/80">
                Showing{" "}
                <span className="font-semibold numeric">{leads.length}</span> of{" "}
                <span className="font-semibold numeric">{totalLeads}</span> leads
                — the list loads up to 50,000 at a time. Narrow the filters to
                see the rest.
              </div>
            ) : undefined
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
                              Object.entries({
                                status: filters.status,
                                venue: filters.venueId,
                                area: filters.area,
                                quality: filters.quality,
                                eventFrom: filters.eventFrom,
                                eventTo: filters.eventTo,
                                createdFrom: filters.createdFrom,
                                createdTo: filters.createdTo,
                              }).filter(([, v]) => !!v) as [string, string][]
                            ),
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
