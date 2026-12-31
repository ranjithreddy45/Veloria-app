# Fix list — the CRM chases the team until the data is right

Owner decision, 22 Dec 2026: stop manual follow-ups. Every "please update the CRM"
ask becomes a **check** that finds the records needing a fix. The person who must
fix them is reminded **once a day** until the data is right; the reminder stops by
itself when it is fixed. Channels: email + bell + WhatsApp.

Shared contract: `src/lib/fix-list/types.ts`. Table: `FixListItem` (prisma/schema.prisma, already added).

## Rules (owner-approved)

1. **Checks, not tasks.** A check reads the data (read-only, never writes CRM data). Fixed = the check no longer finds it.
2. **One message per person per day**, 10:00 India time (window 10:00–11:59 IST so a missed tick retries). Nothing to fix = no message.
3. **Escalation by reminder age**: whole India days since the owner was **first reminded** (`FixListItem.firstNotifiedAt`), not since the data went wrong — so a backlog item still gives its owner 3 mornings before the manager hears:
   - not reminded yet (`firstNotifiedAt` null), or 0–2 days → the owner only (`OWNER`)
   - 3–6 days → owner + their manager (`MANAGER`)
   - 7+ days → also listed in the 7 PM sales report under "Not fixed for a week" (`OWNER_REPORT`)
   - `firstNotifiedAt` is set to now on the person's **own** listed items (where still null) when a digest is **delivered** (any channel) in mode `on`. Listing in a manager's team section does not set it; preview never sets it.
   - It is reset to null when the sync changes an open item's owner (the new owner gets their own 3 days) and when a fixed item comes back.
   - `since` stays for display only ("problem since", the age shown on each line).
   - Checks only ever name ACTIVE owners, so an owner who leaves is replaced at the next sync and the new owner's clock starts fresh.
4. **"This is correct"** with a required reason (min 10 characters) stops reminders for that one item. Managers see every dismissal + reason.
5. **One page**, `/fix-list`: my items for everyone; my team's for managers; everyone for admins/management.
6. **Safety:** env `FIX_LIST_MODE` = `off` (default, does nothing) | `preview` (everything goes ONLY to `FIX_LIST_PREVIEW_TO`, one combined email; no staff bells/WhatsApp) | `on`.

## Checks (first set)

| key | finds | owner |
|---|---|---|
| invoice_paid_not_covered | invoice status PAID but recorded payments < total (₹1 tolerance) | the salesperson on the lead/booking, else the FINANCE user |
| lead_paid_not_won | lead (not deleted) with ≥1 recorded payment/advance, status not Won | lead owner |
| lead_won_no_payment | Won ≥7 days, no payment, won on or after 1 Oct 2026 IST (owner, 22 Dec). `since` = won date + 7 days | lead owner |
| overdue_no_followup | overdue installment with no payment date/note/activity for 3 days (Collections definitions). `since` = when the 3 days ran out | salesperson |
| leads_owned_by_leaver | open, not-deleted lead whose owner user is inactive | Head of Sales |
| attendance_away_unapproved | away-from-office punch not approved/rejected within 1 day | the person who must decide it |
| attendance_flag_unreviewed | attendance guard flag not reviewed within 2 days | HR Head (Management for HR Head's own) |

`since` = when it became a problem (shown as the item's age; escalation counts from `firstNotifiedAt`, see rule 3). Labels must be staff-safe: customer phones masked (`maskPhoneName` in `src/lib/crm/lead-name-mask.ts`), no vendor costs.

## Engine (`src/lib/fix-list/run.server.ts`)

- **Sync**: run every check (each in try/catch). A check returns `{ candidates, skippedRecordIds }`. Upsert each candidate on (checkKey, recordId): new → since = candidate.since ?? now; seen → lastSeenAt = now, refresh owner/label/href (owner changed → firstNotifiedAt = null); previously resolved and back → clear resolvedAt, since = candidate.since ?? now, firstNotifiedAt = null. Rows of a check that ran OK but no longer returned them → resolvedAt = now. **Skipped records** (`skippedRecordIds`, and any candidate without an owner) are still a problem with nobody to chase: their open rows keep owner/since/firstNotifiedAt (only lastSeenAt moves) and are never resolved; no row is created or re-opened for one. **A check that threw resolves nothing.** Dismissals are sticky.
- **Failed checks**: after each sync, a check that threw (or whose rows could not be saved) → `reportSystemFailure` once per India day per check (claim `fix-list:<day>:check-failed:<key>`), and that check's items are left OUT of the rest of today's digests (nobody is chased on stale data).
- **Digest** per person: their open, not-dismissed items grouped by check (title, howToFix, up to 10 lines each + "and N more", age in days, link). Managers also get "Your team — not fixed for 3+ days", grouped by person.
- **Manager** = the person's `Employee.reportingManager` user (active). Fallback: HR-ops MANAGEMENT/CEO role holders (`roleHolders` in `src/lib/hr-ops/server/people.ts`). Never yourself.
- **Once a day per recipient, per channel**: claim via `cronLaneLease.createMany({skipDuplicates})` like `sendDailySalesReport`, keys `fix-list:<IST day>:<userId>:bell` / `:email` / `:wa`. A channel that fails gives its claim back and is retried alone on the next tick (no duplicate bell). If failures are still happening from 11:00 IST, the admins get one `reportSystemFailure` that day (claim `fix-list:<day>:alerted`); same in preview mode.
- **Time limits**: each `sendEmail` / `sendWhatsApp` gets 20 s (`Promise.race`; a timeout counts as a failure, and a send that answers late may still arrive, so a retry can duplicate one message in that rare case). A run stops starting new people after 120 s; the unclaimed rest go on the next tick. The fix-list block is the last job in the fast lane.
- **Bell**: `Notification` type SYSTEM, title "CRM fix list: N to fix", actionUrl `/fix-list`.
- **WhatsApp**: only if `FIX_LIST_WHATSAPP_TEMPLATE` is set and the user has a phone. Positional params in insertion order: `{ name, count, link }`. Template draft (UTILITY, en; Meta rejects a body that ends with a variable): "Hi {{1}}, you have {{2}} item(s) to fix in the Veloria CRM today. Please open your fix list: {{3}} Thank you." (`docs/fix-list/WHATSAPP_TEMPLATE.md`).
- Wired into the fast cron lane under `withCronLease("job:fix-list", …)`, after every other job.
- **Preview on demand**: `POST /api/cron/fix-list-preview` (same `Authorization: Bearer <CRON_SECRET>` as every cron route) → `sendFixListPreviewNow()`: needs mode `preview` or `on`; runs a sync, builds every person's digest exactly as the 10 AM run would (failed checks left out), and emails one combined preview ONLY to `FIX_LIST_PREVIEW_TO`, any time of day, ignoring the daily claims. Never a bell, WhatsApp or staff email; never sets lastNotifiedDay / firstNotifiedAt. The email starts with a short intro (what it is, mode, how many people would get a message, open items per check). The route answers with counts only, no names.
- 7 PM report: `fixListWeekOld(now)` → per person count + longest reminder age, for open, not-dismissed items whose owner was first reminded ≥7 whole days ago (`firstNotifiedAt`; never an item not reminded yet). Caption: "Reminded every morning for 7 days or more and still not fixed or marked correct." Shown only in the full (owner/manager) copy, not the restricted salesperson copy.

## Not in scope

No CRM record is ever changed by this feature. No deletion of FixListItem rows.
