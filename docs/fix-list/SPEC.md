# Fix list — the CRM chases the team until the data is right

Owner decision, 22 Dec 2026: stop manual follow-ups. Every "please update the CRM"
ask becomes a **check** that finds the records needing a fix. The person who must
fix them is reminded **once a day** until the data is right; the reminder stops by
itself when it is fixed. Channels: email + bell + WhatsApp.

Shared contract: `src/lib/fix-list/types.ts`. Table: `FixListItem` (prisma/schema.prisma, already added).

## Rules (owner-approved)

1. **Checks, not tasks.** A check reads the data (read-only, never writes CRM data). Fixed = the check no longer finds it.
2. **One message per person per day**, 10:00 India time (window 10:00–11:59 IST so a missed tick retries). Nothing to fix = no message.
3. **Escalation by age** (whole days since `since`):
   - 0–2 days → the owner only (`OWNER`)
   - 3–6 days → owner + their manager (`MANAGER`)
   - 7+ days → also listed in the 7 PM sales report under "Not fixed for a week" (`OWNER_REPORT`)
4. **"This is correct"** with a required reason (min 10 characters) stops reminders for that one item. Managers see every dismissal + reason.
5. **One page**, `/fix-list`: my items for everyone; my team's for managers; everyone for admins/management.
6. **Safety:** env `FIX_LIST_MODE` = `off` (default, does nothing) | `preview` (everything goes ONLY to `FIX_LIST_PREVIEW_TO`, one combined email; no staff bells/WhatsApp) | `on`.

## Checks (first set)

| key | finds | owner |
|---|---|---|
| invoice_paid_not_covered | invoice status PAID but recorded payments < total (₹1 tolerance) | the salesperson on the lead/booking, else the FINANCE user |
| lead_paid_not_won | lead (not deleted) with ≥1 recorded payment/advance, status not Won | lead owner |
| lead_won_no_payment | Won ≥7 days, no payment. `since` = won date + 7 days | lead owner |
| overdue_no_followup | overdue installment with no payment date/note/activity for 3 days (Collections definitions). `since` = when the 3 days ran out | salesperson |
| leads_owned_by_leaver | open, not-deleted lead whose owner user is inactive | Head of Sales |
| attendance_away_unapproved | away-from-office punch not approved/rejected within 1 day | the person who must decide it |
| attendance_flag_unreviewed | attendance guard flag not reviewed within 2 days | HR Head (Management for HR Head's own) |

`since` = when it became a problem (so escalation counts from then). Labels must be staff-safe: customer phones masked (`maskPhoneName` in `src/lib/crm/lead-name-mask.ts`), no vendor costs.

## Engine (`src/lib/fix-list/run.server.ts`)

- **Sync**: run every check (each in try/catch). Upsert each candidate on (checkKey, recordId): new → since = candidate.since ?? now; seen → lastSeenAt = now, refresh owner/label/href; previously resolved and back → clear resolvedAt, since = candidate.since ?? now. Rows of a check that ran OK but no longer returned them → resolvedAt = now. **A check that threw resolves nothing.** Dismissals are sticky.
- **Digest** per person: their open, not-dismissed items grouped by check (title, howToFix, up to 10 lines each + "and N more", age in days, link). Managers also get "Your team — not fixed for 3+ days", grouped by person.
- **Manager** = the person's `Employee.reportingManager` user (active). Fallback: HR-ops MANAGEMENT/CEO role holders (`roleHolders` in `src/lib/hr-ops/server/people.ts`). Never yourself.
- **Once a day per recipient**: claim via `cronLaneLease.createMany({skipDuplicates})` like `sendDailySalesReport`, key `fix-list:<IST day>:<userId>`.
- **Bell**: `Notification` type SYSTEM, title "CRM fix list: N to fix", actionUrl `/fix-list`.
- **WhatsApp**: only if `FIX_LIST_WHATSAPP_TEMPLATE` is set and the user has a phone. Positional params in insertion order: `{ name, count, link }`. Template draft (UTILITY, en): "Hi {{1}}, you have {{2}} item(s) to fix in the Veloria CRM today. Please open your fix list: {{3}}".
- Wired into the fast cron lane under `withCronLease("job:fix-list", …)`.
- 7 PM report: `fixListWeekOld(now)` → per person count + oldest age, for open, not-dismissed items aged ≥7 days; shown only in the full (owner/manager) copy, not the restricted salesperson copy.

## Not in scope

No CRM record is ever changed by this feature. No deletion of FixListItem rows.
