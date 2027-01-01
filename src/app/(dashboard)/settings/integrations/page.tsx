import Link from "next/link";
import { CreditCard, AudioLines } from "lucide-react";
import type { Metadata } from "next";
import {
  Activity,
  ChevronRight,
  Calculator,
  MessageSquare,
  Share2,
  Calendar,
  Webhook,
  PhoneCall,
  Inbox,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { LOOK_BUTTON, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";

export const metadata: Metadata = { title: "Integrations" };

// ============================================================
// Integration Hub — Available Integrations
// ============================================================

const integrations = [
  {
    title: "Tally",
    description:
      "Sync invoices, payments, and payouts with Tally accounting software.",
    href: "/settings/integrations/tally",
    icon: Calculator,
    color:
      "bg-[#f8e9ef] text-[#852d50] dark:bg-[#a23d65]/25 dark:text-[#f0b3c9]",
    status: "Placeholder",
  },
  {
    title: "WhatsApp Business",
    description:
      "Send booking confirmations, reminders, and updates via WhatsApp Cloud API.",
    href: "/settings/integrations/whatsapp",
    icon: MessageSquare,
    color:
      "bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400",
    status: "Active",
  },
  {
    title: "WhatsApp Inbound Log",
    description:
      "Every webhook event Weflux/Meta delivered — auth, parse and contact-match result, raw payload, replay. Verify replies are captured.",
    href: "/settings/integrations/whatsapp-inbound",
    icon: Inbox,
    color:
      "bg-teal-100 text-teal-600 dark:bg-teal-950 dark:text-teal-400",
    status: "Active",
  },
  {
    title: "Google Calendar",
    description:
      "Sync bookings and events with Google Calendar for seamless scheduling.",
    href: "/settings/integrations/google-calendar",
    icon: Calendar,
    color:
      "bg-blue-100 text-blue-600 dark:bg-blue-950 dark:text-blue-400",
    status: "Preview",
  },
  {
    title: "Social Media",
    description:
      "Share events and promotions on Instagram, Facebook, Twitter, and LinkedIn.",
    href: "/settings/integrations/social",
    icon: Share2,
    color: "bg-pink-100 text-pink-600 dark:bg-pink-950 dark:text-pink-400",
    status: "Placeholder",
  },
  {
    title: "Lead Capture",
    description:
      "Auto-capture leads from Facebook Ads, Google Ads, IndiaMart, JustDial, and more via webhooks.",
    href: "/settings/integrations/lead-capture",
    icon: Webhook,
    color: "bg-[#eeeafb] text-[#6846a5] dark:bg-[#8d6ecf]/20 dark:text-[#c9b8f2]",
    status: "Active",
  },
  {
    // Payments were missing from this hub entirely — the only integration that
    // moves money, and the one page nobody could find. It is env-configured
    // (RAZORPAY_KEY_*) rather than DB-configured, so it has no settings form
    // like WhatsApp or Tally do, and it was simply never given a card.
    //
    // The authoritative status lives on the Payments page, which runs a LIVE
    // probe against Razorpay — it can tell a rotated key from a missing one,
    // which neither a settings form nor an env check can. So this links there
    // rather than duplicating a weaker answer.
    title: "Payment Gateway",
    description:
      "Razorpay — live/test mode, key validity and webhook status. Checked against Razorpay directly, not just read from config.",
    href: "/payments",
    icon: CreditCard,
    color: "bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-400",
    status: "Active",
  },
  {
    // CallVibe replaced Runo. It is DB-configured (an account email + password,
    // because CallVibe issues no API key) and it cannot push to us, so the card
    // links to the page where the import is switched on and tested.
    title: "CallVibe",
    description:
      "AI call recording, transcripts and scoring. Imports calls onto the contact timeline and pushes leads out to agents.",
    href: "/settings/integrations/callvibe",
    icon: AudioLines,
    color: "bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400",
    status: "Active",
  },
  {
    title: "Cloud Telephony",
    description:
      "Connect Exotel, Knowlarity, or MyOperator for click-to-call and automatic call recording.",
    href: "/settings/integrations/telephony",
    icon: PhoneCall,
    color: "bg-cyan-100 text-cyan-600 dark:bg-cyan-950 dark:text-cyan-400",
    status: "Active",
  },
];

const STATUS_TONE: Record<string, "teal" | "gold" | "grey"> = { Active: "teal", Preview: "gold", Placeholder: "grey" };
const STATUS_WORD: Record<string, string> = { Active: "Active", Preview: "Preview", Placeholder: "Not set up" };

export default function IntegrationsPage() {
  const count = (status: string) => integrations.filter((i) => i.status === status).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Integrations"
        help={<PageHelp id="integrations" />}
        description="Review each connection, what it syncs and any missing setup steps."
      >
        <Link href="/settings/integrations/health" className={LOOK_BUTTON}>
          <Activity className="size-4" aria-hidden />
          Integration health
        </Link>
      </PageHeader>

      <MetricStrip>
        <StatTile label="Services" value={integrations.length} sub="Listed on this page" />
        <StatTile label="Active" value={count("Active")} sub="Open to set up or review" />
        <StatTile label="Preview" value={count("Preview")} sub="Early version" />
        <StatTile label="Not set up" value={count("Placeholder")} sub="Not available yet" />
      </MetricStrip>

      <SectionCard
        title="Connections"
        description="For what is connected right now, open Integration health."
        flush
      >
        <ul>
          {integrations.map((integration) => {
            const Icon = integration.icon;
            const isActive = integration.status !== "Placeholder";
            const row = (
              <>
                <span
                  aria-hidden
                  className={`flex size-[34px] shrink-0 items-center justify-center rounded-[10px] ${integration.color}`}
                >
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={LOOK_ROW_NAME}>{integration.title}</span>
                  <span className={`${LOOK_ROW_SUB} line-clamp-2`}>{integration.description}</span>
                </span>
                <Badge variant={STATUS_TONE[integration.status] ?? "grey"} dot className="shrink-0">
                  {STATUS_WORD[integration.status] ?? integration.status}
                </Badge>
                {isActive ? (
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-[#a09499]" />
                ) : (
                  <span aria-hidden className="size-4 shrink-0" />
                )}
              </>
            );
            return (
              <li
                key={integration.title}
                className="border-t border-[color:var(--look-rule,var(--border))] first:border-t-0"
              >
                {isActive ? (
                  <Link
                    href={integration.href}
                    className="flex items-center gap-[11px] px-[15px] py-4 outline-none transition-colors hover:bg-[color:var(--look-hover,transparent)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 sm:px-[22px]"
                  >
                    {row}
                  </Link>
                ) : (
                  <div className="flex items-center gap-[11px] px-[15px] py-4 opacity-70 sm:px-[22px]">{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      </SectionCard>
    </div>
  );
}
