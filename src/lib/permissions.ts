import { BD_CRM_ADMINS_ONLY } from "@/config/feature-flags";
import { bdCrmClosedTo, isBdCrmPermission } from "@/lib/acq/rbac";

// ============================================================
// Permission Definitions
// ============================================================

export type Permission =
  // Hall Owners (B2B / owner-side CRM)
  | "owners:read"
  | "owners:create"
  | "owners:update"
  | "owners:delete"
  // Contacts
  | "contacts:read"
  | "contacts:create"
  | "contacts:update"
  | "contacts:delete"
  // Leads
  | "leads:read"
  | "leads:create"
  | "leads:update"
  | "leads:delete"
  | "leads:assign"
  // Pipeline
  | "pipeline:read"
  | "pipeline:update"
  | "pipeline:manage"
  // Bookings
  | "bookings:read"
  | "bookings:create"
  | "bookings:update"
  | "bookings:delete"
  // Block a venue slot on the REDUCED advance (REDUCED_ADVANCE_PCT) instead of
  // the full booking advance the payment terms require. Its own permission,
  // deliberately narrow: collecting the advance is Sales's job, so Sales must
  // never commit inventory on a part payment. Finance sees the money actually
  // land and carries that judgement. It is a lower bar, not no bar — nobody
  // blocks a slot with nothing paid.
  | "bookings:block-reduced-advance"
  // Block a date or slot on the calendar (BlackoutDate). Its own permission on
  // purpose: blocking is day-to-day floor work that sales and coordinators do,
  // while settings:venues — which used to be the only way in — also unlocks
  // venue public info, customer-facing content, business contact details and
  // GST rates. Only SUPER_ADMIN held that, so nobody else could block a date.
  | "bookings:blackout"
  | "bookings:cancel"
  // Tasks
  | "tasks:read"
  | "tasks:create"
  | "tasks:update"
  | "tasks:delete"
  | "tasks:assign"
  // Invoices
  | "invoices:read"
  | "invoices:create"
  | "invoices:update"
  | "invoices:delete"
  | "invoices:send"
  | "invoices:cancel" // manager/super-admin: approve invoice cancellation
  // Payments
  | "payments:read"
  | "payments:create"
  // Raise a payment REQUEST (link / gateway order) without being able to record
  // money as received. Sales needs this: a slot only confirms once the 20%
  // advance is in, so a rep who cannot ask for money cannot close. Recording a
  // payment stays on payments:create, because recordPayment marks it COMPLETED
  // and credits the invoice immediately — a rep holding that could certify
  // their own advance and confirm their own booking.
  | "payments:link"
  | "payments:update"
  | "payments:refund"
  | "payments:cancel" // manager/super-admin: approve payment cancellation
  // Finance module (double-entry GL)
  | "finance:read"
  // Settings
  | "settings:read"
  | "settings:update"
  | "settings:venues"
  | "settings:templates"
  // Users
  | "users:read"
  | "users:create"
  | "users:update"
  | "users:delete"
  | "users:manage-roles"
  // Dashboard
  | "dashboard:read"
  | "dashboard:analytics"
  // Pricing
  | "pricing:read"
  | "pricing:manage"
  // Quotes
  | "quotes:read"
  | "quotes:create"
  | "quotes:update"
  | "quotes:delete"
  | "quotes:send"
  | "quotes:approve"
  | "quotes:revise"
  // Contracts
  | "contracts:read"
  | "contracts:create"
  | "contracts:update"
  | "contracts:send"
  // Packages
  | "packages:read"
  | "packages:create"
  | "packages:update"
  | "packages:delete"
  // Vendors
  | "vendors:read"
  | "vendors:create"
  | "vendors:update"
  | "vendors:delete"
  | "vendors:assign"
  | "vendor-categories:manage" // super-admin: add/edit vendor categories
  // Operations
  | "operations:read"
  | "operations:create"
  | "operations:update"
  // Event Operations + supply chain + support (new ops modules)
  | "beo:read"
  | "beo:write"
  | "kitchen:read"
  | "kitchen:write"
  | "procurement:read"
  | "procurement:write"
  | "support:read"
  | "support:write"
  | "logistics:read"
  | "logistics:write"
  // Projects (venue readiness)
  | "projects:read"
  | "projects:create"
  | "projects:update"
  | "projects:approve"
  | "projects:audit"
  | "projects:manage"
  // HR / People
  | "hr:read"
  | "hr:write"
  | "hr:admin"
  | "hr:approve"
  | "recruit:read"
  | "recruit:write"
  | "hr:statutory"
  | "hr:payroll"
  // Menu
  | "menu:read"
  | "menu:create"
  | "menu:update"
  | "menu:delete"
  // Guests
  | "guests:read"
  | "guests:create"
  | "guests:update"
  | "guests:delete"
  | "guests:checkin"
  // Workflows
  | "workflows:read"
  | "workflows:create"
  | "workflows:update"
  | "workflows:delete"
  // Resources
  | "resources:read"
  | "resources:create"
  | "resources:update"
  | "resources:delete"
  // Inventory
  | "inventory:read"
  | "inventory:create"
  | "inventory:update"
  | "inventory:delete"
  // Staff
  | "staff:read"
  | "staff:create"
  | "staff:update"
  | "staff:payroll"
  // Rentals
  | "rentals:read"
  | "rentals:create"
  | "rentals:update"
  | "rentals:delete"
  // Payouts
  | "payouts:read"
  | "payouts:create"
  | "payouts:approve"
  // Commissions
  | "commissions:read"
  | "commissions:create"
  | "commissions:approve"
  // Forecasting & Budget
  | "forecast:read"
  | "forecast:create"
  | "budget:read"
  | "budget:create"
  | "budget:update"
  // Accounting Sync
  | "accounting:read"
  | "accounting:sync"
  // Insurance
  | "insurance:read"
  | "insurance:create"
  | "insurance:update"
  | "insurance:delete"
  // Campaigns
  | "campaigns:read"
  | "campaigns:create"
  | "campaigns:update"
  | "campaigns:send"
  // Communications
  | "communications:read"
  | "communications:create"
  | "communications:delete"
  // WhatsApp
  | "whatsapp:read"
  | "whatsapp:send"
  | "whatsapp:reply"
  // Referrals
  | "referrals:read"
  | "referrals:create"
  | "referrals:update"
  // Social Media
  | "social:read"
  | "social:create"
  | "social:update"
  // Email Templates
  | "email-templates:read"
  | "email-templates:create"
  | "email-templates:update"
  | "email-templates:delete"
  // Loyalty
  | "loyalty:read"
  | "loyalty:manage"
  // Corporate Accounts (farming)
  | "accounts:read"
  | "accounts:manage"
  // Surveys
  | "surveys:read"
  | "surveys:create"
  | "surveys:update"
  | "surveys:delete"
  // Reviews
  | "reviews:read"
  | "reviews:moderate"
  // Widget
  | "widget:read"
  | "widget:manage"
  // Gallery
  | "gallery:read"
  | "gallery:create"
  | "gallery:update"
  | "gallery:delete"
  // Tastings
  | "tastings:read"
  | "tastings:create"
  | "tastings:update"
  // Analytics & Performance
  | "analytics:read"
  | "analytics:advanced"
  | "performance:read"
  // Quality & Six Sigma
  | "quality:read"
  // Competitors
  | "competitors:read"
  | "competitors:create"
  | "competitors:update"
  | "competitors:delete"
  // Vendor Portal
  | "vendor-portal:access"
  | "vendor-portal:bids"
  | "vendor-portal:payouts"
  // Venue Owner portal (/venue-portal): counts for the owner's own venues only
  | "venue-portal:access"
  // Settings → Venue owners: invite owner logins and choose their venues
  | "venue-owners:manage"
  // Phase 12: System Infrastructure
  | "documents:read"
  | "documents:create"
  | "documents:delete"
  | "emergency:read"
  | "emergency:create"
  | "emergency:update"
  | "currency:read"
  | "currency:manage"
  | "multi-venue:read"
  | "multi-venue:manage"
  | "sms:read"
  | "sms:manage"
  // Portal (Client-facing)
  | "portal:access"
  | "portal:bookings"
  | "portal:invoices"
  | "portal:payments"
  // Execution & Accountability
  | "execution:read"
  | "execution:create"
  | "execution:update"
  | "execution:approve"
  | "sop:read"
  | "sop:create"
  | "sop:update"
  | "sop:delete"
  | "escalations:read"
  | "escalations:create"
  | "escalations:manage"
  | "performance:manage"
  | "performance:awards"
  | "referrals:manage"
  | "referrals:rewards"
  | "referrals:assets"
  | "invitations:send"
  | "invitations:read"
  | "reminders:manage"
  // Growth engine — marketing attribution, self-serve quotes, e-sign, franchise
  | "marketing:read"
  | "marketing:manage"
  | "publicquotes:read"
  | "publicquotes:manage"
  | "esign:read"
  | "esign:create"
  | "esign:send"
  | "esign:update"
  | "franchise:read"
  | "franchise:manage"
  | "franchise:onboard"
  | "franchise:revshare"
  | "franchise:payout:approve"
  // AI
  | "ai:use"
  | "ai:admin";

// ============================================================
// All Permissions (for SUPER_ADMIN)
// ============================================================

export const ALL_PERMISSIONS: Permission[] = [
  "owners:read",
  "owners:create",
  "owners:update",
  "owners:delete",
  "contacts:read",
  "contacts:create",
  "contacts:update",
  "contacts:delete",
  "leads:read",
  "leads:create",
  "leads:update",
  "leads:delete",
  "leads:assign",
  "pipeline:read",
  "pipeline:update",
  "pipeline:manage",
  "bookings:read",
  "bookings:create",
  "bookings:update",
  "bookings:delete",
  "bookings:block-reduced-advance",
  "bookings:blackout",
  "bookings:cancel",
  "tasks:read",
  "tasks:create",
  "tasks:update",
  "tasks:delete",
  "tasks:assign",
  "invoices:read",
  "invoices:create",
  "invoices:update",
  "invoices:delete",
  "invoices:send",
  "invoices:cancel",
  "payments:read",
  "payments:create",
  "payments:link",
  "payments:update",
  "payments:refund",
  "payments:cancel",
  "finance:read",
  "settings:read",
  "settings:update",
  "settings:venues",
  "settings:templates",
  "users:read",
  "users:create",
  "users:update",
  "users:delete",
  "users:manage-roles",
  "dashboard:read",
  "dashboard:analytics",
  "pricing:read",
  "pricing:manage",
  "quotes:read",
  "quotes:create",
  "quotes:update",
  "quotes:delete",
  "quotes:send",
  "quotes:approve",
  "quotes:revise",
  "contracts:read",
  "contracts:create",
  "contracts:update",
  "contracts:send",
  "packages:read",
  "packages:create",
  "packages:update",
  "packages:delete",
  "vendors:read",
  "vendors:create",
  "vendors:update",
  "vendors:delete",
  "vendors:assign",
  "vendor-categories:manage",
  "operations:read",
  "operations:create",
  "operations:update",
  "beo:read",
  "beo:write",
  "kitchen:read",
  "kitchen:write",
  "procurement:read",
  "procurement:write",
  "support:read",
  "support:write",
  "logistics:read",
  "logistics:write",
  "projects:read",
  "projects:create",
  "projects:update",
  "projects:approve",
  "projects:audit",
  "projects:manage",
  "hr:read",
  "hr:write",
  "hr:admin",
  "hr:approve",
  "recruit:read",
  "recruit:write",
  "hr:statutory",
  "hr:payroll",
  "menu:read",
  "menu:create",
  "menu:update",
  "menu:delete",
  "guests:read",
  "guests:create",
  "guests:update",
  "guests:delete",
  "guests:checkin",
  "workflows:read",
  "workflows:create",
  "workflows:update",
  "workflows:delete",
  "resources:read",
  "resources:create",
  "resources:update",
  "resources:delete",
  "inventory:read",
  "inventory:create",
  "inventory:update",
  "inventory:delete",
  "staff:read",
  "staff:create",
  "staff:update",
  "staff:payroll",
  "rentals:read",
  "rentals:create",
  "rentals:update",
  "rentals:delete",
  "payouts:read",
  "payouts:create",
  "payouts:approve",
  "commissions:read",
  "commissions:create",
  "commissions:approve",
  "forecast:read",
  "forecast:create",
  "budget:read",
  "budget:create",
  "budget:update",
  "accounting:read",
  "accounting:sync",
  "insurance:read",
  "insurance:create",
  "insurance:update",
  "insurance:delete",
  "campaigns:read",
  "campaigns:create",
  "campaigns:update",
  "campaigns:send",
  "communications:read",
  "communications:create",
  "communications:delete",
  "whatsapp:read",
  "whatsapp:send",
  "whatsapp:reply",
  "referrals:read",
  "referrals:create",
  "referrals:update",
  "social:read",
  "social:create",
  "social:update",
  "email-templates:read",
  "email-templates:create",
  "email-templates:update",
  "email-templates:delete",
  "loyalty:read",
  "loyalty:manage",
  "accounts:read",
  "accounts:manage",
  "surveys:read",
  "surveys:create",
  "surveys:update",
  "surveys:delete",
  "reviews:read",
  "reviews:moderate",
  "widget:read",
  "widget:manage",
  "gallery:read",
  "gallery:create",
  "gallery:update",
  "gallery:delete",
  "tastings:read",
  "tastings:create",
  "tastings:update",
  "analytics:read",
  "analytics:advanced",
  "performance:read",
  "quality:read",
  "competitors:read",
  "competitors:create",
  "competitors:update",
  "competitors:delete",
  "documents:read",
  "documents:create",
  "documents:delete",
  "emergency:read",
  "emergency:create",
  "emergency:update",
  "currency:read",
  "currency:manage",
  "multi-venue:read",
  "multi-venue:manage",
  "sms:read",
  "sms:manage",
  "vendor-portal:access",
  "vendor-portal:bids",
  "vendor-portal:payouts",
  "venue-portal:access",
  "venue-owners:manage",
  "portal:access",
  "portal:bookings",
  "portal:invoices",
  "portal:payments",
  "execution:read",
  "execution:create",
  "execution:update",
  "execution:approve",
  "sop:read",
  "sop:create",
  "sop:update",
  "sop:delete",
  "escalations:read",
  "escalations:create",
  "escalations:manage",
  "performance:manage",
  "performance:awards",
  "referrals:manage",
  "referrals:rewards",
  "referrals:assets",
  "invitations:send",
  "invitations:read",
  "reminders:manage",
  "marketing:read",
  "marketing:manage",
  "publicquotes:read",
  "publicquotes:manage",
  "esign:read",
  "esign:create",
  "esign:send",
  "esign:update",
  "franchise:read",
  "franchise:manage",
  "franchise:onboard",
  "franchise:revshare",
  "franchise:payout:approve",
  "ai:use",
  "ai:admin",
];

// ============================================================
// Role -> Permission Mapping
// ============================================================

/**
 * Everything the ADMIN role carries. Lifted out of ROLE_PERMISSIONS so FINANCE
 * can be built from the same list instead of a copy that silently drifts.
 */
const ADMIN_PERMISSIONS: Permission[] = [
    "bookings:blackout",
    "payments:link",
    "owners:read",
    "owners:create",
    "owners:update",
    "owners:delete",
    "contacts:read",
    "contacts:create",
    "contacts:update",
    "contacts:delete",
    "leads:read",
    "leads:create",
    "leads:update",
    "leads:delete",
    "leads:assign",
    "pipeline:read",
    "pipeline:update",
    "pipeline:manage",
    "bookings:read",
    "bookings:create",
    "bookings:update",
    "bookings:delete",
    "bookings:cancel",
    "tasks:read",
    "tasks:create",
    "tasks:update",
    "tasks:delete",
    "tasks:assign",
    "invoices:read",
    "invoices:create",
    "invoices:update",
    "invoices:delete",
    "invoices:send",
    "invoices:cancel",
    "payments:read",
    "payments:create",
    "payments:update",
    "payments:refund",
    "payments:cancel",
    "finance:read",
    "vendor-categories:manage",
    "pricing:read",
    "pricing:manage",
    "quotes:read",
    "quotes:create",
    "quotes:update",
    "quotes:delete",
    "quotes:send",
    "quotes:approve",
    "quotes:revise", // edit an approved/sent/converted quote in place
    "contracts:read",
    "contracts:create",
    "contracts:update",
    "contracts:send",
    "packages:read",
    "packages:create",
    "packages:update",
    "packages:delete",
    "vendors:read",
    "vendors:create",
    "vendors:update",
    "vendors:delete",
    "vendors:assign",
    "operations:read",
    "operations:create",
    "operations:update",
    "projects:read",
    "projects:create",
    "projects:update",
    "projects:approve",
    "projects:audit",
    "projects:manage",
    "hr:read",
    "hr:write",
    "hr:admin",
    "hr:approve",
    "hr:statutory",
    "hr:payroll",
    "recruit:read",
    "recruit:write",
    "menu:read",
    "menu:create",
    "menu:update",
    "menu:delete",
    "guests:read",
    "guests:create",
    "guests:update",
    "guests:delete",
    "guests:checkin",
    "workflows:read",
    "workflows:create",
    "workflows:update",
    "workflows:delete",
    "resources:read",
    "resources:create",
    "resources:update",
    "resources:delete",
    "inventory:read",
    "inventory:create",
    "inventory:update",
    "inventory:delete",
    "staff:read",
    "staff:create",
    "staff:update",
    "staff:payroll",
    "rentals:read",
    "rentals:create",
    "rentals:update",
    "rentals:delete",
    "payouts:read",
    "payouts:create",
    "payouts:approve",
    "commissions:read",
    "commissions:create",
    "commissions:approve",
    "forecast:read",
    "forecast:create",
    "budget:read",
    "budget:create",
    "budget:update",
    "accounting:read",
    "accounting:sync",
    "insurance:read",
    "insurance:create",
    "insurance:update",
    "insurance:delete",
    "campaigns:read",
    "campaigns:create",
    "campaigns:update",
    "campaigns:send",
    "communications:read",
    "communications:create",
    "communications:delete",
    "whatsapp:read",
    "whatsapp:send",
    "whatsapp:reply",
    "referrals:read",
    "referrals:create",
    "referrals:update",
    "social:read",
    "social:create",
    "social:update",
    "email-templates:read",
    "email-templates:create",
    "email-templates:update",
    "email-templates:delete",
    "settings:read",
    "settings:update",
    "settings:venues",
    "settings:templates",
    "users:read",
    "users:create",
    "users:update",
    "users:manage-roles",
    "dashboard:read",
    "dashboard:analytics",
    "loyalty:read",
    "loyalty:manage",
    "accounts:read",
    "accounts:manage",
    "surveys:read",
    "surveys:create",
    "surveys:update",
    "surveys:delete",
    "reviews:read",
    "reviews:moderate",
    "widget:read",
    "widget:manage",
    "gallery:read",
    "gallery:create",
    "gallery:update",
    "gallery:delete",
    "tastings:read",
    "tastings:create",
    "tastings:update",
    "analytics:read",
    "analytics:advanced",
    "performance:read",
    "quality:read",
    "competitors:read",
    "competitors:create",
    "competitors:update",
    "competitors:delete",
    "documents:read",
    "documents:create",
    "documents:delete",
    "emergency:read",
    "emergency:create",
    "emergency:update",
    "currency:read",
    "currency:manage",
    "multi-venue:read",
    "multi-venue:manage",
    "sms:read",
    "sms:manage",
    "execution:read",
    "execution:create",
    "execution:update",
    "execution:approve",
    "sop:read",
    "sop:create",
    "sop:update",
    "sop:delete",
    "escalations:read",
    "escalations:create",
    "escalations:manage",
    "performance:manage",
    "performance:awards",
    "referrals:manage",
    "referrals:rewards",
    "referrals:assets",
    "invitations:send",
    "invitations:read",
    "reminders:manage",
    "marketing:read",
    "marketing:manage",
    "publicquotes:read",
    "publicquotes:manage",
    "esign:read",
    "esign:create",
    "esign:send",
    "esign:update",
    "franchise:read",
    "franchise:manage",
    "franchise:onboard",
    "franchise:revshare",
    "franchise:payout:approve",
    "ai:use",
    "ai:admin",
    "venue-portal:access",
    "venue-owners:manage",
];

export const ROLE_PERMISSIONS: Record<string, Permission[]> = {
  SUPER_ADMIN: [...ALL_PERMISSIONS],

  ADMIN: [
    ...ADMIN_PERMISSIONS,
  ],

  SALES_EXEC: [
    "bookings:blackout",
    // Raise and send the bill, and ask for the advance. Recording money
    // received stays with finance (payments:create).
    "invoices:create",
    "invoices:send",
    "payments:link",
    "performance:read", // own KRA scorecard + performance area
    "support:read", // view customer issues (ticket creation/replies owned by Support/Ops)
    "contacts:read",
    "contacts:create",
    "contacts:update",
    "leads:read",
    "leads:create",
    "leads:update",
    "widget:read", // web inquiries are inbound leads — Sales triages them
    "widget:manage",
    "pipeline:read",
    "pipeline:update",
    "bookings:read",
    "bookings:create",
    "bookings:update",
    "tasks:read",
    "tasks:create",
    "tasks:update",
    "invoices:read",
    "payments:read",
    "pricing:read",
    "quotes:read",
    "quotes:create",
    "quotes:update",
    "quotes:send",
    "contracts:read",
    "packages:read",
    "vendors:read",
    "communications:read",
    "communications:create",
    "whatsapp:read",
    "whatsapp:send",
    "whatsapp:reply",
    "referrals:read",
    "referrals:create",
    "campaigns:read",
    "dashboard:read",
    "loyalty:read",
    "accounts:read",
    "reviews:read",
    "gallery:read",
    "tastings:read",
    "tastings:create",
    "analytics:read",
    "performance:read",
    "competitors:read",
    "referrals:manage",
    "referrals:rewards",
    "referrals:assets",
    "invitations:read",
    "marketing:read",
    "publicquotes:read",
    "esign:read",
    "esign:create",
    "esign:send",
    "ai:use",
  ],

  // Sales Head / GM — manager over SALES_EXEC (Corporate + Inside Sales reps).
  // Superset of SALES_EXEC plus manager-level sales capabilities
  // (lead reassignment/deletion, pipeline management, quote approval, team analytics & performance oversight).
  SALES_HEAD: [
    "bookings:blackout",
    // Raise and send the bill, and ask for the advance. Recording money
    // received stays with finance (payments:create).
    "invoices:create",
    "invoices:send",
    "payments:link",
    // --- everything SALES_EXEC has ---
    "performance:read", // own + team KRA scorecard / performance area
    "contacts:read",
    "contacts:create",
    "contacts:update",
    "leads:read",
    "leads:create",
    "leads:update",
    "pipeline:read",
    "pipeline:update",
    "bookings:read",
    "bookings:create",
    "bookings:update",
    "tasks:read",
    "tasks:create",
    "tasks:update",
    "invoices:read",
    "payments:read",
    "pricing:read",
    "quotes:read",
    "quotes:create",
    "quotes:update",
    "quotes:send",
    "contracts:read",
    "packages:read",
    "vendors:read",
    "communications:read",
    "communications:create",
    "whatsapp:read",
    "whatsapp:send",
    "whatsapp:reply",
    "referrals:read",
    "referrals:create",
    "campaigns:read",
    "dashboard:read",
    "loyalty:read",
    "accounts:read",
    "accounts:manage",
    "reviews:read",
    "gallery:read",
    "tastings:read",
    "tastings:create",
    "analytics:read",
    "competitors:read",
    "referrals:manage",
    "referrals:rewards",
    "referrals:assets",
    "invitations:read",
    "ai:use",
    // --- manager-level sales additions ---
    "widget:read", // web inquiries (inbound leads)
    "widget:manage",
    "leads:delete", // remove junk/duplicate leads for the team
    "leads:assign", // reassign leads across reps
    "tasks:assign", // assign follow-up tasks to reps
    "pipeline:manage", // manage stages / team pipeline
    "quotes:approve", // approve quotes raised by reps
    "quotes:revise", // edit an approved/sent/converted quote in place
    "contracts:create",
    "contracts:update",
    "contracts:send",
    "dashboard:analytics", // team analytics dashboard
    "analytics:advanced", // advanced sales analytics
    "quality:read", // quality & Six Sigma dashboards
    "performance:manage", // run / oversee team performance (KRA)
    "invitations:send",
    "marketing:read",
    "marketing:manage",
    "publicquotes:read",
    "publicquotes:manage",
    "esign:read",
    "esign:create",
    "esign:send",
    "esign:update",
  ],

  EVENT_COORDINATOR: [
    "bookings:blackout",
    "beo:read", "beo:write", "kitchen:read", "kitchen:write",
    "support:read", "support:write", "logistics:read",
    "contacts:read",
    "leads:read",
    "bookings:read",
    "bookings:update",
    "tasks:read",
    "tasks:create",
    "tasks:update",
    "tasks:assign",
    "invoices:read",
    "payments:read",
    "quotes:read",
    "contracts:read",
    "packages:read",
    "vendors:read",
    "vendors:assign",
    "operations:read",
    "operations:create",
    "operations:update",
    "menu:read",
    "menu:create",
    "menu:update",
    "guests:read",
    "guests:create",
    "guests:update",
    "guests:checkin",
    "workflows:read",
    "resources:read",
    "resources:create",
    "inventory:read",
    "inventory:create",
    "staff:read",
    "rentals:read",
    "rentals:create",
    "dashboard:read",
    "settings:read",
    "gallery:read",
    "gallery:create",
    "tastings:read",
    "tastings:create",
    "tastings:update",
    "reviews:read",
    "surveys:read",
    "analytics:read",
    "performance:read",
    "documents:read",
    "documents:create",
    "emergency:read",
    "emergency:create",
    "execution:read",
    "execution:create",
    "execution:update",
    "sop:read",
    "escalations:read",
    "escalations:create",
    "invitations:send",
    "invitations:read",
    "reminders:manage",
    "esign:read",
    "esign:create",
    "esign:send",
    "ai:use",
  ],

  FINANCE: [
    // 2026-09-28 — Ranjith asked for Finance to have admin access, confirmed
    // after being shown exactly what it adds: users:manage-roles (Finance can
    // promote any account, including their own, to SUPER_ADMIN), users:create,
    // settings:update, hr:payroll + staff:payroll (every salary in the
    // company), and ~25 delete permissions. His call, recorded here so the
    // reason is not lost. Revert by restoring the finance-scoped list from git
    // history (the commit that introduced this line).
    ...ADMIN_PERMISSIONS,
    // Kept because ADMIN does NOT carry these two — a plain admin list would
    // silently take the 10% slot-blocking power away from Finance.
    "bookings:block-reduced-advance",
    "procurement:read",
  ],

  STAFF: [
    "contacts:read",
    "bookings:read",
    "tasks:read",
    "tasks:update",
    "operations:read",
    "guests:read",
    "guests:checkin",
    "dashboard:read",
    "execution:read",
    "execution:update",
  ],

  CLIENT: [
    "portal:access",
    "portal:bookings",
    "portal:invoices",
    "portal:payments",
  ],

  VENDOR: [
    "vendor-portal:access",
    "vendor-portal:bids",
    "vendor-portal:payouts",
  ],

  // External property owner: the venue portal and nothing else. Deliberately
  // NOT bookings:read / leads:read — those unlock staff actions that return
  // customer names, and host-scope.ts treats a bookings:read holder as staff.
  VENUE_OWNER: ["venue-portal:access"],

  // ---- BD / Acquisition CRM roles ----
  // Server-side BD authorization is enforced by acqCan() (src/lib/acq/rbac.ts);
  // these grants make the BD CRM nav + pages reachable for the right people.
  BD_EXECUTIVE: [
    "dashboard:read",
    "owners:read",
    "owners:create",
    "owners:update",
    "contacts:read",
    "performance:read", // own KRA scorecard + performance area
  ],
  BD_HEAD: [
    "dashboard:read",
    "owners:read",
    "owners:create",
    "owners:update",
    "owners:delete",
    "contacts:read",
    "franchise:read",
    "franchise:manage",
    "franchise:onboard",
  ],
  OPERATIONS: [
    "bookings:blackout",
    "beo:read", "beo:write", "kitchen:read", "kitchen:write",
    "procurement:read", "procurement:write", "support:read", "support:write",
    "logistics:read", "logistics:write",
    "communications:read", "communications:create", "sms:read", "sms:manage", "whatsapp:read",
    "dashboard:read",
    "owners:read",
    "operations:read",
    "operations:update",
    "tasks:read",
    "tasks:update",
    "projects:read",
    "projects:audit", // ops runs the deep audit + sign-off on a readied venue
    "projects:manage", // ops can manage project procurement/vendor/rate-card on a readied venue
    "execution:read",
    "execution:update",
    "bookings:read",
    "ai:use", // owner, 2 Jan 2027: Veloria AI for the Operations team
  ],
  // Operations Head — full operations oversight across all events + vendor mgmt.
  OPERATIONS_HEAD: [
    "bookings:blackout",
    "beo:read", "beo:write", "kitchen:read", "kitchen:write",
    "procurement:read", "procurement:write", "support:read", "support:write",
    "logistics:read", "logistics:write",
    "communications:read", "communications:create", "sms:read", "sms:manage", "whatsapp:read",
    "dashboard:read",
    "owners:read",
    "operations:read", "operations:update",
    "tasks:read", "tasks:create", "tasks:update",
    "projects:read", "projects:audit", "projects:manage",
    "execution:read", "execution:update",
    "bookings:read",
    "vendors:read", "vendors:assign",
    "resources:read", "staff:read",
    "analytics:read", "payments:read", "invoices:read",
  ],
  // Customer Relationship Manager — owns one or more venues (VenueCrmAssignment)
  // and works Sales like a sales rep plus Operations for THOSE venues only;
  // every query is narrowed by src/lib/crm-venue/scope.ts. LEADS are the
  // exception (owner decision, 16 Dec 2026): full access to every lead, with
  // reassign and delete, like a Sales Head. Deliberately NOT granted:
  // approvals (quotes:approve/revise, execution:approve), pipeline:manage, recording or
  // refunding money (payments:create/update/refund — Finance records receipts),
  // cancellations, company-wide analytics/reports/AI/marketing, settings, and
  // procurement (its approve step shares procurement:write).
  CUSTOMER_RELATIONSHIP_MANAGER: [
    // --- Sales (sales-rep level, own venues) ---
    "dashboard:read",
    "performance:read",
    "contacts:read", "contacts:create", "contacts:update",
    // Leads: every lead in the company, reassign and delete included.
    "leads:read", "leads:create", "leads:update", "leads:assign", "leads:delete",
    "pipeline:read", "pipeline:update",
    "tasks:read", "tasks:create", "tasks:update",
    "quotes:read", "quotes:create", "quotes:update", "quotes:send",
    "pricing:read", "packages:read",
    "bookings:read", "bookings:create", "bookings:update", "bookings:blackout",
    // Raise and send the bill, and ask for the advance. Recording money
    // received stays with finance (payments:create).
    "invoices:read", "invoices:create", "invoices:send",
    "payments:read", "payments:link",
    "contracts:read",
    "esign:read", "esign:create", "esign:send",
    "communications:read", "communications:create",
    "whatsapp:read", "whatsapp:send", "whatsapp:reply",
    // --- Operations (event execution for own venues) ---
    "operations:read", "operations:create", "operations:update",
    "beo:read", "beo:write", "kitchen:read", "kitchen:write",
    "execution:read", "execution:create", "execution:update",
    "logistics:read", "logistics:write",
    "support:read", "support:write",
    "vendors:read", "vendors:assign",
    "guests:read", "guests:create", "guests:update", "guests:checkin",
    "tastings:read", "tastings:create", "tastings:update",
    "menu:read", "resources:read", "inventory:read", "rentals:read",
    "documents:read", "documents:create",
    "emergency:read", "emergency:create",
    "escalations:read", "escalations:create",
    "sop:read",
    "invitations:read", "invitations:send",
    "reminders:manage",
    "gallery:read", "gallery:create",
    "reviews:read",
  ],
  // Property Manager — property readiness + event-day execution for their venue.
  PROPERTY_MANAGER: [
    "bookings:blackout",
    "dashboard:read",
    "bookings:read",
    "beo:read", "kitchen:read", "logistics:read",
    "operations:read", "operations:update",
    "execution:read", "execution:update",
    "tasks:read", "tasks:update",
    "communications:read",
    "resources:read",
  ],
  PROJECTS_EXEC: [
    "dashboard:read",
    "owners:read",
    "projects:read",
    "projects:create",
    "projects:update",
    "projects:manage",
    "tasks:read",
    "tasks:create",
    "tasks:update",
    "vendors:read",
    "vendors:assign",
  ],
  PROJECTS_HEAD: [
    "dashboard:read",
    "owners:read",
    "projects:read",
    "projects:create",
    "projects:update",
    "projects:approve", // approves the CapEx projection + final handover go-ahead
    "projects:manage", // manages project procurement/vendor/rate-card + clears the QC gate
    "tasks:read",
    "tasks:create",
    "tasks:update",
    "vendors:read",
    "vendors:assign",
    "analytics:read",
    "quality:read",
  ],
  DESIGN_EXEC: [
    "dashboard:read",
    "owners:read",
    "projects:read",
    "tasks:read",
    "tasks:update",
    "gallery:read",
  ],
  DESIGN_HEAD: [
    "dashboard:read",
    "owners:read",
    "projects:read",
    "tasks:read",
    "tasks:create",
    "tasks:update",
    "gallery:read",
    "analytics:read",
  ],
  LEGAL: [
    "dashboard:read",
    "owners:read",
    "contracts:read",
  ],
  // Marketing team — campaigns end-to-end, channel/attribution analytics, the
  // lead + enquiry books (read-only, to see what each channel produced),
  // creative assets and shared documents. No pricing, money or settings.
  MARKETING: [
    "dashboard:read",
    "campaigns:read",
    "campaigns:create",
    "campaigns:update",
    "campaigns:send",
    "analytics:read",
    "leads:read",
    "contacts:read",
    "gallery:read",
    "gallery:create",
    "gallery:update",
    "documents:read",
    "documents:create",
    "tasks:read",
    "tasks:create",
  ],
  // HR / People module roles
  HR_MANAGER: [
    "dashboard:read",
    "hr:read",
    "hr:write",
    "hr:admin",
    "hr:approve",
    "hr:statutory",
    "hr:payroll",
    "recruit:read",
    "recruit:write",
    "analytics:read",
    "quality:read",
  ],
  HR_EXECUTIVE: [
    "dashboard:read",
    "hr:read",
    "hr:write",
    "hr:approve",
    "recruit:read",
    "recruit:write",
  ],
  AUDITOR: [
    "dashboard:read",
    "hr:read",
    "analytics:read",
    "quality:read",
    "finance:read", // accountant portal — read-only access to Finance
    "marketing:read",
  ],
};

// BD CRM for admins only (BD_CRM_ADMINS_ONLY, feature-flags.ts): while that is
// on, no other role holds an owners:* permission. Taken away here, once, so
// the menu, the route guard and every hasPermission() check agree. The lists
// above stay as written, which is what switching it off gives back.
if (BD_CRM_ADMINS_ONLY) {
  for (const role of Object.keys(ROLE_PERMISSIONS)) {
    if (bdCrmClosedTo(role)) {
      ROLE_PERMISSIONS[role] = ROLE_PERMISSIONS[role].filter((p) => !isBdCrmPermission(p));
    }
  }
}

// ============================================================
// Route → required permission (enforced in middleware, edge-safe).
// Most-specific (longest) prefix wins. Routes not listed are open to any
// internal role. SUPER_ADMIN and ADMIN bypass all route gating.
// ============================================================
export const ROUTE_PERMISSIONS: { prefix: string; permission: Permission }[] = [
  // More specific first (the lookup sorts by length, but keep readable).
  { prefix: "/admin/draw", permission: "bookings:read" }, // Guest Draw register (managers)
  { prefix: "/settings/users", permission: "users:read" },
  // Everyone's own notification switches (e.g. Employee Punch-ins): any staff
  // member can open it; it only reads and writes their own preferences.
  { prefix: "/settings/notifications", permission: "dashboard:read" },
  { prefix: "/settings/roles", permission: "users:manage-roles" },
  { prefix: "/settings/privacy", permission: "users:manage-roles" }, // DPDP request queue + consent ledger
  { prefix: "/settings/public-quotes", permission: "publicquotes:read" },
  // Smart-routing / rep-availability settings sub-pages. rep-availability is
  // intentionally gated to leads:read (not settings:read) so Sales reps can
  // view the board; the routing config page rides the broader /settings gate.
  { prefix: "/settings/rep-availability", permission: "leads:read" },
  { prefix: "/settings/whatsapp-catalog", permission: "settings:update" },
  { prefix: "/marketing", permission: "analytics:read" },
  { prefix: "/feedback", permission: "reviews:read" },
  { prefix: "/franchise", permission: "franchise:read" },
  { prefix: "/bd", permission: "owners:read" },
  { prefix: "/projects", permission: "projects:read" },
  // Employee Handbook is for EVERY staff member, not just HR — the specific
  // prefix must sit before the broad /people gate (first match wins).
  { prefix: "/people/handbook", permission: "dashboard:read" },
  { prefix: "/people", permission: "hr:read" },
  { prefix: "/recruitment", permission: "recruit:read" },
  { prefix: "/owners", permission: "owners:read" },
  { prefix: "/leads", permission: "leads:read" },
  { prefix: "/pipeline", permission: "pipeline:read" },
  { prefix: "/contacts", permission: "contacts:read" },
  { prefix: "/quotes", permission: "quotes:read" },
  { prefix: "/quotations", permission: "quotes:read" },
  { prefix: "/contracts", permission: "contracts:read" },
  { prefix: "/bookings", permission: "bookings:read" },
  { prefix: "/availability", permission: "bookings:read" },
  { prefix: "/tasks", permission: "tasks:read" },
  { prefix: "/invoices", permission: "invoices:read" },
  { prefix: "/payments", permission: "payments:read" },
  { prefix: "/collections", permission: "invoices:read" }, // who owes what and when; the page scopes rows itself (collections.server.ts)
  { prefix: "/finance", permission: "finance:read" },
  { prefix: "/beo", permission: "beo:read" },
  { prefix: "/kitchen", permission: "kitchen:read" },
  { prefix: "/procurement", permission: "procurement:read" },
  { prefix: "/support", permission: "support:read" },
  { prefix: "/logistics", permission: "logistics:read" },
  { prefix: "/payouts", permission: "payouts:read" },
  { prefix: "/commissions", permission: "commissions:read" },
  { prefix: "/insurance", permission: "insurance:read" },
  { prefix: "/reports", permission: "analytics:read" },
  { prefix: "/analytics", permission: "analytics:read" },
  { prefix: "/quality", permission: "quality:read" },
  { prefix: "/vendors", permission: "vendors:read" },
  { prefix: "/packages", permission: "packages:read" },
  { prefix: "/pricing", permission: "pricing:read" },
  { prefix: "/menu", permission: "menu:read" },
  { prefix: "/inventory", permission: "inventory:read" },
  { prefix: "/rentals", permission: "rentals:read" },
  { prefix: "/staff", permission: "staff:read" },
  { prefix: "/resources", permission: "resources:read" },
  { prefix: "/campaigns", permission: "campaigns:read" },
  { prefix: "/referrals", permission: "referrals:read" },
  { prefix: "/loyalty", permission: "loyalty:read" },
  { prefix: "/accounts", permission: "accounts:read" },
  { prefix: "/site-visits", permission: "tastings:read" },
  { prefix: "/surveys", permission: "surveys:read" },
  { prefix: "/reviews", permission: "reviews:read" },
  { prefix: "/gallery", permission: "gallery:read" },
  { prefix: "/competitors", permission: "competitors:read" },
  { prefix: "/documents", permission: "documents:read" },
  { prefix: "/whatsapp/catalog", permission: "whatsapp:read" },
  { prefix: "/whatsapp", permission: "whatsapp:read" },
  { prefix: "/performance", permission: "performance:read" },
  { prefix: "/crm", permission: "communications:read" },
  { prefix: "/inquiries", permission: "leads:read" },
  { prefix: "/concierge", permission: "bookings:read" }, // team inbox for customer-app conversations
  { prefix: "/settings/business-contact", permission: "settings:venues" }, // customer-app contact details
  { prefix: "/settings/customer-content", permission: "settings:venues" }, // customer-app policies + FAQs
  { prefix: "/settings/venue-owners", permission: "venue-owners:manage" },
  { prefix: "/settings/venue-crm", permission: "settings:venues" }, // venue CRM allocation + monthly targets
  { prefix: "/settings/sales-teams", permission: "leads:assign" }, // Wedding / Corporate / Social team setup
  { prefix: "/settings", permission: "settings:read" },
];

/** The permission a path requires (longest matching prefix wins), or null. */
export function routePermission(pathname: string): Permission | null {
  let best: { prefix: string; permission: Permission } | null = null;
  for (const r of ROUTE_PERMISSIONS) {
    const match = pathname === r.prefix || pathname.startsWith(r.prefix + "/");
    if (match && (!best || r.prefix.length > best.prefix.length)) best = r;
  }
  return best ? best.permission : null;
}

// ============================================================
// Permission Check Functions
// ============================================================

/**
 * Check if a user role has a specific permission.
 */
export function hasPermission(role: string, permission: string): boolean {
  const permissions = ROLE_PERMISSIONS[role];
  if (!permissions) return false;
  return permissions.includes(permission as Permission);
}

/**
 * Get all permissions for a given user role.
 */
export function getUserPermissions(role: string): string[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

/**
 * Check if a user role has ANY of the specified permissions.
 */
export function hasAnyPermission(
  role: string,
  permissions: string[]
): boolean {
  return permissions.some((permission) => hasPermission(role, permission));
}

/**
 * Check if a user role has ALL of the specified permissions.
 */
export function hasAllPermissions(
  role: string,
  permissions: string[]
): boolean {
  return permissions.every((permission) => hasPermission(role, permission));
}
