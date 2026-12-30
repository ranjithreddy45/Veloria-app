// ============================================================
// Feature flags — soft-disabled features kept in the codebase.
// ------------------------------------------------------------
// Flip a flag to bring a feature back: navigation, command palette and the
// route guards all read from here, so re-enabling is a one-line change.
// ============================================================

/**
 * The lead-ops sub-modules (Speed-to-Lead, SLA War-Room, Missed Calls,
 * Cooling Leads). Disabled 2026-09 on request — "may be needed later, not
 * right now". Pages 404, nav + palette entries hide; all code stays intact.
 * Background automations (SLA reminder crons) are unaffected.
 */
export const LEAD_OPS_PAGES_ENABLED = false;

/**
 * BD deal page — Projection and Contract tabs. Removed from the deal page
 * 2026-09 on request (the contract lifecycle lives in BD → Contracts; the
 * pre-contract checks moved into the Negotiation tab). Code stays intact.
 */
export const DEAL_PROJECTION_TAB_ENABLED = false;
export const DEAL_CONTRACT_TAB_ENABLED = false;

/**
 * The Projects module (Venues, Portfolio, CapEx Rate Card, Project Vendors,
 * snags, handover). Hidden 2026-09-28 on request — "we will use it later".
 *
 * Pages 404, the nav band and command-palette entries hide, the BD deal page
 * stops offering "Convert to Project", and the daily project-escalation job
 * stops notifying (it would point people at a 404). Nothing is deleted: every
 * project, snag and rate-card row stays in the database, and flipping this to
 * true brings the module back exactly as it was.
 */
export const PROJECTS_MODULE_ENABLED = false;

/**
 * Team Chat (/chat). Removed from the menu 2026-12-30 on the owner's request.
 * It had 15 messages in all, the last one on 27 Sep 2026.
 *
 * The page 404s and the menu entry hides. Nothing is deleted: every channel
 * and message stays in the database, and flipping this to true brings the
 * page back exactly as it was. (WhatsApp Chats is a different page and stays.)
 */
export const TEAM_CHAT_ENABLED = false;

/**
 * The Franchise module (/franchise: partners, onboarding, revenue share).
 * Removed from the menu 2026-12-30 on the owner's request; no partner had
 * ever been added.
 *
 * Pages 404 and the menu band hides. Nothing is deleted, and flipping this to
 * true brings the module back exactly as it was.
 */
export const FRANCHISE_MODULE_ENABLED = false;

/**
 * BD CRM (/bd and /owners: BD leads, deals, contracts, properties and hall
 * owners) for admins only. Set 2026-12-30 on the owner's request: "Disable BD
 * CRM to everyone except to admins."
 *
 * While true, only Super Admin and Admin can open BD CRM or use any of its
 * actions. For every other role the menu entries hide, the pages answer
 * "not authorized", BD records leave the search box, BD PDFs refuse, and BD
 * alerts (new lead, follow-up due, contract reminders) are not delivered,
 * because they would point at a page the person cannot open. A role override
 * in Settings cannot hand it back.
 *
 * Nothing is deleted and no one's role changes: every BD lead, deal, contract
 * and owner stays as it is, still assigned to whoever held it, and links
 * already sent to hall owners (contract and projection PDFs) keep working.
 * Flipping this to false restores each role's BD access exactly as it was.
 */
export const BD_CRM_ADMINS_ONLY = true;
