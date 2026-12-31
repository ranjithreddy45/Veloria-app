"use client";

// ============================================================
// Settings hub — a Zoho-style categorized, searchable Setup landing. Surfaces
// every configuration area grouped into clear categories, with a live "Search
// settings" filter. Items link to their existing routes (unchanged).
// ============================================================

import * as React from "react";
import Link from "next/link";
import {
  Building2, MapPin, Bell, Users, ShieldCheck, History, Siren,
  Kanban, Target, UserCheck, GitBranch, Percent, Gift, Workflow, CheckSquare, SlidersHorizontal,
  AlertOctagon, Zap, FileText, FileSignature, ClipboardCheck, FileInput,
  Plug, MessageCircle, Phone, Calendar, Share2, Calculator, IndianRupee,
  Trash2, ChevronRight, Route, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ListSearch } from "@/components/ui/list-card";
import { LOOK_CARD, LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";

interface Item {
  label: string;
  href: string;
  icon: LucideIcon;
  desc?: string;
  /** Shown only when the page says the viewer holds venue-owners:manage. */
  venueOwners?: true;
  /** Shown only when the page says the viewer holds leads:assign. */
  salesTeams?: true;
}
interface Category { title: string; icon: LucideIcon; accent: string; items: Item[] }

const CATEGORIES: Category[] = [
  {
    title: "General", icon: Building2, accent: "text-blue-600 bg-blue-50 dark:bg-blue-950/50 dark:text-blue-300",
    items: [
      { label: "Venues", href: "/settings/venues", icon: MapPin, desc: "Halls, capacities & availability" },
      { label: "Business contact", href: "/settings/business-contact", icon: Phone, desc: "Numbers, email and hours customers see" },
      { label: "Customer content", href: "/settings/customer-content", icon: FileText, desc: "Policies and FAQs in the customer app" },
      { label: "Notifications", href: "/settings/notifications", icon: Bell, desc: "Email & SMS preferences" },
    ],
  },
  {
    title: "Security & access", icon: ShieldCheck, accent: "text-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 dark:text-emerald-300",
    items: [
      { label: "Users", href: "/settings/users", icon: Users, desc: "Team members & invites" },
      { label: "Roles & permissions", href: "/settings/roles", icon: ShieldCheck, desc: "Who can do what" },
      { label: "Venue owners", href: "/settings/venue-owners", icon: Building2, desc: "Owner logins: lead & booking counts only", venueOwners: true },
      { label: "Two-factor authentication", href: "/settings/security", icon: ShieldCheck, desc: "Authenticator app for your own sign-in" },
      { label: "Activity log", href: "/settings/activity-log", icon: History, desc: "Full audit trail" },
      { label: "Emergency response", href: "/settings/emergency", icon: Siren, desc: "Venue safety protocols & incident log" },
    ],
  },
  {
    title: "Sales & pipeline", icon: Kanban, accent: "text-violet-600 bg-violet-50 dark:bg-violet-950/50 dark:text-violet-300",
    items: [
      { label: "Pipeline stages", href: "/settings/pipeline", icon: Kanban, desc: "Deal stages & flow" },
      { label: "Scoring rules", href: "/settings/scoring-rules", icon: Target, desc: "Lead scoring" },
      { label: "Assignment rules", href: "/settings/assignment-rules", icon: UserCheck, desc: "Auto-route leads" },
      { label: "Sales teams", href: "/settings/sales-teams", icon: Users, desc: "Wedding, Corporate & Social teams: members, heads, routing", salesTeams: true },
      { label: "Smart routing", href: "/settings/routing", icon: Route, desc: "Route to the available, lightest-loaded, best-matched rep" },
      { label: "Rep availability", href: "/settings/rep-availability", icon: UserCheck, desc: "Live rep availability & load" },
      { label: "Blueprints", href: "/settings/blueprints", icon: GitBranch, desc: "Stage process guards" },
      { label: "Commissions", href: "/settings/commissions", icon: Percent, desc: "Payout rules" },
      { label: "Referral rules", href: "/settings/referral-rules", icon: Gift, desc: "Referral rewards" },
      { label: "BD CRM config", href: "/settings/bd-config", icon: SlidersHorizontal, desc: "Acquisition floors & sign-off thresholds" },
    ],
  },
  {
    title: "Automation", icon: Zap, accent: "text-amber-600 bg-amber-50 dark:bg-amber-950/50 dark:text-amber-300",
    items: [
      { label: "Workflows", href: "/settings/workflows", icon: Workflow, desc: "Trigger-based automation" },
      { label: "Approval rules", href: "/settings/approval-rules", icon: CheckSquare, desc: "Sign-off gates" },
      { label: "Escalation rules", href: "/settings/escalation-rules", icon: AlertOctagon, desc: "SLA escalations" },
      { label: "Macros", href: "/settings/macros", icon: Zap, desc: "One-click action sets" },
    ],
  },
  {
    title: "Templates", icon: FileText, accent: "text-pink-600 bg-pink-50 dark:bg-pink-950/50 dark:text-pink-300",
    items: [
      { label: "Email templates", href: "/settings/email-templates", icon: FileText, desc: "Reusable emails" },
      { label: "Contract templates", href: "/settings/contract-templates", icon: FileSignature, desc: "Agreements" },
      { label: "SOP templates", href: "/settings/sop-templates", icon: ClipboardCheck, desc: "Ops checklists" },
      { label: "Webforms", href: "/settings/webforms", icon: FileInput, desc: "Lead capture forms" },
    ],
  },
  {
    title: "Channels & integrations", icon: Plug, accent: "text-cyan-600 bg-cyan-50 dark:bg-cyan-950/50 dark:text-cyan-300",
    items: [
      { label: "All integrations", href: "/settings/integrations", icon: Plug, desc: "Connected services" },
      { label: "WhatsApp", href: "/settings/integrations/whatsapp", icon: MessageCircle },
      { label: "WhatsApp auto-catalog", href: "/settings/whatsapp-catalog", icon: MessageCircle, desc: "Catalog funnel auto-replies" },
      { label: "Telephony", href: "/settings/integrations/telephony", icon: Phone },
      { label: "Google Calendar", href: "/settings/integrations/google-calendar", icon: Calendar },
      { label: "Social", href: "/settings/integrations/social", icon: Share2 },
      { label: "Tally", href: "/settings/integrations/tally", icon: Calculator },
      { label: "Currency", href: "/settings/integrations/currency", icon: IndianRupee },
    ],
  },
  {
    title: "Data administration", icon: Trash2, accent: "text-slate-600 bg-slate-100 dark:bg-slate-800 dark:text-slate-300",
    items: [
      { label: "Recycle bin", href: "/settings/trash", icon: Trash2, desc: "Restore deleted records" },
    ],
  },
];

export function SettingsHub({
  canManageVenueOwners = false,
  canManageSalesTeams = false,
}: {
  canManageVenueOwners?: boolean;
  canManageSalesTeams?: boolean;
}) {
  const [q, setQ] = React.useState("");
  const query = q.trim().toLowerCase();

  // Items behind a stricter permission than the hub itself (settings:read).
  const permitted = React.useMemo(
    () =>
      CATEGORIES.map((c) => ({
        ...c,
        items: c.items.filter(
          (it) => (!it.venueOwners || canManageVenueOwners) && (!it.salesTeams || canManageSalesTeams),
        ),
      })).filter((c) => c.items.length > 0),
    [canManageVenueOwners, canManageSalesTeams],
  );

  const categories = React.useMemo(() => {
    if (!query) return permitted;
    return permitted
      .map((c) => ({
        ...c,
        items: c.items.filter(
          (it) => it.label.toLowerCase().includes(query) || it.desc?.toLowerCase().includes(query) || c.title.toLowerCase().includes(query),
        ),
      }))
      .filter((c) => c.items.length > 0);
  }, [query, permitted]);

  return (
    <div className="space-y-4">
      {/* Search */}
      <ListSearch
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search settings"
        className="md:max-w-[410px]"
        inputClassName="md:bg-card"
      />

      {categories.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No settings match &ldquo;{q}&rdquo;.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {categories.map((cat) => (
            <section key={cat.title} className={`${LOOK_CARD} min-w-0 p-4`}>
              <div className="mb-2 flex items-center gap-2.5 px-1">
                <span className={cn("flex size-8 items-center justify-center rounded-[9px]", cat.accent)}>
                  <cat.icon className="size-4" />
                </span>
                <h2 className={LOOK_CARD_TITLE}>{cat.title}</h2>
              </div>
              <ul>
                {cat.items.map((it) => (
                  <li key={it.href}>
                    <Link
                      href={it.href}
                      className="group flex min-h-10 items-center gap-2.5 rounded-[9px] px-1.5 py-1.5 transition-colors hover:bg-primary/5"
                    >
                      <it.icon
                        className="size-4 shrink-0 text-muted-foreground group-hover:text-primary"
                        strokeWidth={1.9}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-semibold leading-tight text-foreground group-hover:text-primary">
                          {it.label}
                        </span>
                        {it.desc && (
                          <span className="block truncate text-[12px] text-muted-foreground">{it.desc}</span>
                        )}
                      </span>
                      <ChevronRight className="size-3.5 shrink-0 text-transparent transition-colors group-hover:text-primary" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
