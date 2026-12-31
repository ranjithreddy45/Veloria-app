# HR-ops UX redesign: proposal for release 2

22 Dec 2026. Branch `hr-ops/phase-6-dashboards`. Read-only review: no code was run or changed. This is a proposal for the owner, not a plan that has been approved.

## 0. Where this starts from

- HR-ops is **live in production with every switch on** (tasks, outbound, checklists, eod, recruitment, hire_reviews, scorecard, integrity, dashboards, reports). This redesign ships as a **second release** on top of a module people already use. Nothing in it may move, delete or rewrite a record.
- Sources: the three user guides (`USER_GUIDE_EMPLOYEE.md`, `USER_GUIDE_HR.md`, `USER_GUIDE_MANAGEMENT.md`), the journey audit (`JOURNEY_AUDIT.md`, 17 ranked issues), the HR-ops pages under `src/app/(dashboard)/hr-ops/` (39 pages), the menu (`src/config/navigation.ts:430-482`), and the shared UI pieces (`PageHeader`, `QuickActions`, `StatTile`, `EmptyState`, `src/config/modules.ts`).
- House rules this proposal keeps:
  - **Keep the live vibrant look.** The calm redesign was rejected. No app-wide visual change. Every package below ships with real-page before/after screenshots for the owner first.
  - The page-header chip comes from `src/config/modules.ts` (`hr-ops`: ClipboardList, amber). Pages never pick their own chip or colour.
  - Page actions follow `QuickActions`: at most 3 pills plus "More", verb labels ("New task", not "HR tasks"). Navigation is the sidebar's job.
  - Do not add a route `loading.tsx` (the Next 16.1.6 prefetch race).
  - Do not "fix" the `cn()`/tailwind-merge type-scale behaviour. The live look depends on it.
  - Schema changes stay additive. Any new switch is a new `HrOpsFlag` row, off by default.

## 1. What people come to do

The guides boil down to a few jobs. The redesign is judged by how few taps each takes.

| Who | The job | How often |
|---|---|---|
| Any employee | Act on a task given to me (acknowledge, update, attach proof, submit, explain a delay) | When notified |
| Any employee | Interview a candidate or approve an offer ("My part in hiring") | When notified |
| New joiner | Give 30- and 90-day feedback | Twice |
| Anyone flagged | Explain an integrity flag, once | Rarely |
| HR Executive / HR Head | Tick today's checklist, submit the 7 pm end-of-day report | Daily |
| HR Head | Give tasks, run hiring requests, record HR facts, dispute a score | Daily / weekly |
| Recruiter | Move candidates through steps, explain hiring delays | Daily |
| Verifier | Check finished tasks and checklist items | Daily |
| Department Head | Approve offers for my department, see my team | When asked |
| Reporting manager | Write new-joiner reviews, read my team's view | When asked |
| Management / CEO | See what is late and needs me, decide (time, offers, flags, disputes) | Daily |
| Auditor | Read everything, change nothing | Occasional |

Most people arrive **from a notification**, do one thing, and leave. Only HR staff and management use the module as a workspace.

## 2. What gets in the way today

Each item has evidence. "JA #n" refers to the ranked table at the end of `JOURNEY_AUDIT.md`.

### 2.1 The menu is built on the wrong key

- The whole **HR accountability** group (14 entries, `navigation.ts:434-456`) is gated on the CRM permission `hr:read`. What a person may do in HR-ops is decided by **HR-ops grants** (`HrOpsRoleGrant`). The two don't line up:
  - People with `hr:read` but no matching grant see entries that refuse them: **HR-ops settings** for everyone (JA #15), **New task** for auditors, the HR dashboard and attention list for HR Executives (the dashboard redirects them to tasks).
  - People with a grant but no `hr:read` see nothing: **Department Heads** can't find requisitions (JA #4), and Verifiers or Management on a non-HR CRM role have no menu at all.
- 12 working pages have **no menu entry**: My part in hiring (JA #5, although the management guide sends Department Heads there), Recruitment approvals, Bench, Recruitment costs, Recruitment settings, Scorecard settings, Checklist templates, Quality of hire, Metrics drill-down, Person view, EOD detail, and the `open` redirect. People reach them only from a link inside another page or a notification.
- The 14 entries are one flat list in build order (dashboards, then tasks, checklists, EOD, recruitment, reviews, scorecard, integrity, records, approvals, settings). The list doesn't separate "my daily work", "the HR team's work" and "management".

### 2.2 Decisions are spread across six places

Someone who has to decide something can be sent to any of:

| Page | What it holds |
|---|---|
| `/hr-ops/approvals` | Deadline requests and task verifications |
| `/hr-ops/recruitment/approvals` | Requisitions, decidable offer and skip approvals, conflicts, evaluators needed |
| `/hr-ops/recruitment/my-part` | My own offer approvals and owed interviews |
| `/hr-ops/checklists` | Checklist items to verify (mixed in with my own checklist) |
| `/hr-ops/integrity` | Flags to review |
| `/hr-ops/scorecard` | Disputes to decide |

There are two more outside HR-ops (`/me/approvals` for claims, `/me/team-requests` for leave). The approvals page links to two of the others in plain sentences below its own list. Consequences:

- The approvals page says **"Nothing waiting for you"** and then, just below it, **"Recruitment: N items waiting for you"** (`approvals/page.tsx:37` and `:62`; JA #11).
- My Work shows **"Hiring: N"** and the approvals page shows **"Recruitment: M"** for the same person, counted by two different functions (JA #8).
- There is no single "what needs me" count.

### 2.3 The Verifier gap shows up as a UX dead end

This is a rule problem first (JA #1, blocker), but people experience it as UX:

- After **Submit for verification**, the task page says "Waiting for the verifier." Only VERIFIER grant holders are notified. Nobody else can act (`task-machine.ts:135`).
- The attention item says "No verifier assigned … grant the Verifier **or Management** role". Its **Approve or decline** button opens `/hr-ops/approvals`, where management has nothing to approve (JA #3).
- The management guide promises "Until a Verifier is named, finished tasks wait for management to check them." The code does not do that (JA #2).

### 2.4 Links that end in "Not allowed"

- **Notification links:** the reassign notice opens a task the old assignee can no longer see (JA #6). The approval-decided notice opens a candidate page that needs `recruit:read` (JA #10).
- **Record links:** drill-down links go to `/people/{id}`, `/people/attendance/regularizations`, `/performance/kra/{id}` and `/recruitment/candidates/{id}`. Reporting managers, Department Heads and auditors without those CRM permissions land on `/not-authorized` (JA #7, JA #9). The requisition page's **ATS opening** button does the same.
- **Page buttons:** the `DashboardLinks` row (`_components/dashboard-links.tsx`) shows HR dashboard, Recruitment, Attention and Reports on **My HR view** for everyone, including ordinary staff who can't open them (JA #14).
- **Forms:** the task page offers the extension box while an explanation is owed. The server then refuses it (JA #16).
- **Refusals:** most refusals give a reason, which is good. Some don't say who to ask: "Only management can change HR-ops settings."

### 2.5 Pages are long and flat

- **Candidate fair-hiring panel** (`recruitment/candidates/[id]/_components/hr-panel.tsx`): one card holds the hiring record, up to three declaration forms, conflicts, every application's stage-move form, owed scorecards, others' scorecards, offers and the declaration log. It doesn't say what the next step is or who it waits on.
- **Requisition page** (`hr-ops/recruitment/[id]/page.tsx`): the deadlines are clear. They are followed by a dense definition list with "Policy", "optional: …" and "HR's share", which is internal wording.
- **Checklists:** management with no items of their own and nothing to verify see an almost empty page (JA #17).
- **EOD:** for days more than 7 back, the header shows one day and the team card another (JA #12).
- **Raw codes on screen:** offer status shows `DRAFT`/`ACCEPTED` as written in the database. Declarations show `d.context.toLowerCase()` ("evaluation · family"). Approvals show `a.status.toLowerCase()`.

### 2.6 Dashboards: honest numbers, weak signal

The registry is a strength (every number opens its records, AC 17). The presentation undersells it:

- **Tile colour follows the unit, not the meaning** (`metric-tiles.tsx`: PCT is emerald, COUNT is indigo, everything else cyan). "Overdue 7" looks the same as "Completed 7".
- The tile footnote ("Point in time · 7 records") repeats the value for counts and pushes out the one useful line.
- The header's action slot holds `DashboardLinks` (five outline navigation buttons). That breaks the QuickActions rule (navigation pills are the sidebar's job), and it is the same row that shows dead buttons to staff.
- The definition ("how it is counted") is only in the detail table. It isn't on the tile people actually press.

## 3. Principles for release 2

1. **Start from the notification.** Every notice opens a page where the person can act at once. The action comes first on the page, as the task page already does.
2. **One inbox for decisions.** Everything waiting on me, in one list with one count.
3. **Show only what works.** Menu items, buttons and links are built from the same access functions the server uses (`access.ts`, `dashboards.ts canSeeFact/mayShowMetric`). Hiding is never the check, but showing something that will refuse is a bug.
4. **Say the next step and who it waits on**, in plain words, on every record.
5. **Same look, same parts.** Reuse `PageHeader`, `QuickActions`, `StatTile`, `EmptyState`, `StatusPill` and the module chip. No new visual language.
6. **Every refusal names who can help.**

## 4. Proposed shape

### 4.1 Three doors instead of one flat list

The menu is grouped by who you are. Each entry shows only when the person holds a grant that can use it, or `permissions: []` with the page checking.

| Group (sidebar) | Entry | Shown to | Today |
|---|---|---|---|
| **My HR** (existing group, every employee) | My HR view | everyone | exists |
| | **To decide** (the new inbox, with a count) | anyone with at least one item, or any approver role | new (replaces "HR approvals" for most people) |
| | **My part in hiring** | anyone with an evaluator, interviewer or approver role, or an open item | missing today (JA #5) |
| **HR work** (was "HR accountability") | Tasks | HR roles, Verifier, Management, Auditor | "HR tasks" |
| | Checklists | HR roles, Verifier, Management, Auditor | "HR checklists" |
| | End-of-day | HR Head, HR Executive, their managers, Management | exists |
| | Hiring requests | HR roles, Recruiter, **Department Head**, Management, Auditor | "Recruitment accountability", hidden from Department Heads today (JA #4) |
| | New-employee reviews | HR roles, Management, reporting managers with a review owed | exists |
| | HR records | HR Head, HR Executive, Management, Auditor | exists |
| **HR management** | HR dashboard | `canSeeHrDashboard` | exists |
| | Needs attention | CEO, Management, Auditor (read-only) | "Management attention" |
| | Recruitment dashboard | recruitment readers | exists |
| | Reports | report readers | "HR reports" |
| | Scorecard | Management, Auditor, the person scored | "HR scorecard" |
| | Integrity | Management, Auditor (the person flagged reaches their own flag from My HR view) | "Integrity review" |
| | Settings | unscoped CEO or Management (bootstrap: Super Admin) | shown to all `hr:read` today (JA #15) |

Sub-pages (bench, costs, recruitment settings, scorecard settings, checklist templates, quality of hire) stay off the menu. Each one is reached from a "More" menu on its parent page, so it has one obvious way in.

**How the menu reads grants.** The sidebar today filters on CRM permissions only. Release 2 adds one server function, `hrOpsMenuCapabilities(viewer)` in `src/lib/hr-ops/access.ts`. It is pure and built from the existing `holds`/`holdsAnywhere` checks, and returns a set of capability keys. The HR-ops menu entries carry `permissions: []` plus a `hrOps: "<capability>"` key. The layout that already builds the sidebar passes the set through. CRM `hr:read` stops being the gate for HR-ops entries. The middleware stays as it is (it already lets internal roles into `/hr-ops/*`).

### 4.2 "To decide": one inbox

`/hr-ops/decide` (the old `/hr-ops/approvals` URL redirects there, so existing notification links keep working).

- One list, oldest first, each row: what it is, for whom, waiting how long, due when, and one primary button that does the decision in place where the action is simple (approve/decline with a reason), or opens the record where it needs reading (verification with evidence, integrity review, dispute).
- Sources, each through its existing server action and access check:

| Kind | Source today |
|---|---|
| Deadline request | `getApprovalCentre` |
| Task verification | `getApprovalCentre` (plus the fallback in WP0) |
| Checklist verification | `hr-ops-checklist.actions` (verifier list) |
| Requisition, offer approval, stage skip, conflict, evaluator needed | `getRecruitmentQueueCount` items (recruitment approvals) |
| My offer approval, owed interview, owed declaration | `getMyRecruitmentPartCount` items (My part) |
| Integrity flag to review | `hr-ops-integrity.actions` |
| Score dispute to decide | `hr-ops-scorecard.actions` |
| Elsewhere (claims, leave) | one line each with a link, as today |

- **One count function** (`countMyDecisions(viewer)`) feeds the sidebar badge, My Work, the inbox header and the attention panel. This removes JA #8 and JA #11 by construction.
- Filter chips by kind. The empty state appears only when every source is zero.
- The email switch moves to My HR view ("Your HR messages"). Its `revalidatePath` then matches the page it is on (JA #13).

### 4.3 A home for each role

`/hr-ops` already redirects people who can't read the HR dashboard. Release 2 makes the landing explicit:

| Viewer | Lands on |
|---|---|
| CEO / Management | HR dashboard, with "To decide (n)" and "Needs attention first" above the tiles |
| HR Head | HR dashboard, with My today (checklist, EOD, my tasks) first |
| HR Executive / Recruiter | **My HR view**, not the task list: today's checklist, EOD status, my tasks, my hiring requests |
| Department Head / reporting manager | My HR view with the team tab open |
| Auditor | HR dashboard, read-only |
| Anyone else | My HR view |

My HR view gains a small "Today" strip at the top (open tasks, overdue, checklist done/total, EOD due time). It uses `StatTile` with the tile rules below, and every tile links to its list.

### 4.4 Records say what happens next

Every task, hiring request and candidate panel opens with a **next-step line**: one sentence, built on the server from the same state machines (`task-machine.ts`, `recruitment.ts`). For example:

- "Waiting for the Verifier to check it since 21 Dec, 4:10 pm. Due back by 23 Dec."
- "Next: shortlist by 24 Dec (2 days left). Owner: HR Executive."
- "Blocked: nobody unconflicted can approve. Management has been told."

When nobody can act (the Verifier gap), the line says so in red, together with who can fix it.

### 4.5 Tiles that mean something

Changes to `metric-tiles.tsx` and the metric registry only. `StatTile` itself stays as it is.

- Add `tone: "good-when-high" | "bad-when-high" | "neutral"` to each metric spec in `dashboards.ts`. Accent follows tone: bad-when-high (Overdue, Without updates, Missed) is **amber**, or **rose** above its attention threshold. Good-when-high (On-time completion, Completed on time) is **emerald**. Neutral is **indigo**. The trend colour already follows `deltaIntent`, so the two agree.
- The footnote becomes the one-line definition (first clause of `definition`). The record count moves into the aria-label and the drill page, where it is useful.
- "Point in time" becomes a small label beside the value, not a sentence.
- Navigation buttons leave the header action slot (they move to the sidebar's "HR management" group). The header keeps at most: **Export** (reports), **Save view** (dashboards), and **New task** where allowed.

## 5. Work packages

Ordered by risk to live users. Each package is one PR, ships on its own, and comes with before/after screenshots of the real pages. Sizes: S is under a day, M is 1 to 3 days, L is 3 to 5 days, all for one agent working in sequence (no multi-agent work).

### WP0: Unblock verification (blocker, ship first)

- **Today, no code:** grant the MD (or a named person) a company-wide **VERIFIER** role in Settings → Roles. Add it to `RUNBOOK.md` as a go-live check (JA #1, #2).
- **Code:** when no VERIFIER grant covers a task, CEO and Management (never the assignee, never the person who assigned it, if they are the same) may verify it. Notify them on submit. List it in their inbox. Count it in `dashboard-data.ts:629`. Touches `task-machine.ts:135`, `hr-ops-task.actions.ts:436`, `hr-ops-followup.actions.ts:136`, `dashboard-data.ts`, `dashboards.ts:2105-2121` (the wording "Verifier or Management" becomes true).
- Fix the guide line in `USER_GUIDE_MANAGEMENT.md:21` to match whichever path the owner picks.
- **Needs owner decision D1** (section 7). Size S. Folds JA #1, #2, #3.

### WP1: Menu from HR-ops grants

- `hrOpsMenuCapabilities(viewer)` in `access.ts` (pure, unit-tested per role).
- Regroup the menu per 4.1 in `navigation.ts`. Add My part in hiring and To decide. Gate Settings on the admin check. Make Hiring requests visible to Department Heads.
- `modules.test.ts` and the nav tests are updated. `src/config/modules.ts` doesn't change (all entries stay under `/hr-ops`, amber chip).
- Size M. Folds JA #4 (menu half), #5, #15, auditor "New task" (role 8 step 3).

### WP2: "To decide" inbox and one count

- New page `/hr-ops/decide`. `/hr-ops/approvals` redirects there. Add `countMyDecisions`. The My Work hiring card and the approvals count both read it.
- In-place decide for deadline requests and offer/skip approvals (both already have server actions with reason fields). Everything else opens the record.
- Move the email switch to My HR view and revalidate that path.
- Size L. Folds JA #8, #11, #13, and the "empty approvals page" for management.

### WP3: Links that open

- One link builder, `refLinkFor(ref, viewer)`, replaces `refLink(ref)` in `scorecard-links.ts`. It returns `null` when the viewer's CRM permission (`sessionAllows`) or HR-ops access would refuse the target. Callers then render plain text with a "(no access)" hint.
- Notifications: the reassign notice links to `/hr-ops/tasks` with the task title in the text (JA #6). The approval-decided notice links to My part in hiring or the requisition (JA #10).
- The requisition page hides **ATS opening** and candidate links without `recruit:read`, and shows the candidate's code instead.
- `DashboardLinks` is deleted once WP1 lands. Until then it takes viewer capabilities and hides what refuses (JA #14).
- Task page: `can.requestExtension` also requires `!explanationPending` (JA #16).
- Refusals: every "Not allowed" / "Only management …" message ends with who to ask ("Ask a Management member to change this.").
- **Needs owner decision D3** for auditors and `recruit:read`. Size M. Folds JA #6, #7, #9, #10, #14, #16.

### WP4: Role landing and the Today strip

- `/hr-ops` routing per 4.3. My HR view gets the Today strip and an empty state for each section.
- The checklist page gets an empty state for management that links to the team view and templates (JA #17).
- Size M. Folds JA #17.

### WP5: Next-step line on tasks, hiring requests and candidates

- Server-built `nextStep` on task detail, requisition detail and the candidate HR panel.
- Candidate panel split into steps in this order: **Declarations → Stage → Interviews and scorecards → Offer**. Each is collapsible, with the current step open and the others summarised in one line. Same server actions, no rule changes.
- Requisition page: the definition list moves into a "Details" disclosure. "HR's share" becomes "of which HR's delay". "Policy" shows the policy's display name.
- Raw codes get labels through `labels.ts` (offer status, declaration context and relationship, approval status).
- Size L.

### WP6: Dashboard tiles and header

- `tone` on metric specs. Tile accent and footnote per 4.5. Header actions trimmed to QuickActions rules.
- Before/after screenshots of `/hr-ops`, `/hr-ops/recruitment/dashboard` and `/hr-ops/me` at 375, 768 and 1280 px. Owner approves before merge.
- Size S/M.

### WP7: Smaller fixes and copy

- EOD: clamp the day the same way in `getMyEod` and `getEodDay`. Past 7 days, show "Older than 7 days: read only" (JA #12).
- Department matching for requisitions by department id instead of free text (JA #4, data half). Additive: a nullable `departmentId` on the opening link, filled when the requisition is raised, with the current text match kept as a fallback.
- Every empty state on HR-ops pages gets a title, one line saying what will appear there, and one action when one exists.
- Size M. Folds JA #4 (data half), #12.

### WP8: Guides, runbook and tests

- Rewrite the three guides around the three doors and the inbox. Remove every promise the code doesn't keep (JA #2, #9).
- Unit tests: `hrOpsMenuCapabilities` per role, `countMyDecisions` against the sum of its sources, `refLinkFor` per role.
- e2e (`tests/e2e/hr-ops/`, already started): one journey per role from the audit, asserting that no visible link or button reaches `/not-authorized` or "Not allowed".
- Size M.

### Order and size

WP0 first (it unblocks live work). Then WP1 → WP3 → WP2 (menu and links make the inbox reachable and its links trustworthy). Then WP4, WP5, WP6, WP7, WP8. Total: about 3 to 4 weeks for one agent in sequence. WP0 to WP3 alone (about 1.5 weeks) remove every blocker, high and medium item in the journey audit.

## 6. Journey audit items, folded in

| JA # | Sev | Issue (short) | Package |
|---|---|---|---|
| 1 | blocker | No VERIFIER: submitted tasks never complete | WP0 (grant today + fallback) |
| 2 | high | Guide promises a management fallback | WP0, WP8 |
| 3 | high | Attention item: "grant Verifier or Management", empty approvals | WP0, WP2 |
| 4 | high | Department Head can't find or raise requisitions | WP1 (menu), WP7 (department id); raising without an ATS opening is decision D4 |
| 5 | medium | My part in hiring has no menu entry | WP1 |
| 6 | medium | Reassign notice links to a task the old assignee can't open | WP3 |
| 7 | medium | Record links to `/people`, `/performance`, `/recruitment` refuse | WP3 |
| 8 | medium | Two hiring counts disagree | WP2 |
| 9 | medium | Auditors told they can read hiring records | WP3 (D3), WP8 |
| 10 | low | Approval-decided link needs `recruit:read` | WP3 |
| 11 | low | "Nothing waiting" above "N recruitment items" | WP2 |
| 12 | low | EOD day mismatch beyond 7 days | WP7 |
| 13 | low | Email switch revalidates the wrong path | WP2 |
| 14 | low | Dashboard buttons lead to refused pages | WP3, then removed in WP1/WP6 |
| 15 | low | Settings shown to all `hr:read` users | WP1, WP3 (refusal wording) |
| 16 | low | Extension box shown while an explanation is owed | WP3 |
| 17 | low | Near-empty checklist page for management | WP4 |

The security review's open item (S-1: one screen doesn't yet hide a grievance from the person it is about) is not a UX item and isn't fixed here. The inbox (WP2) and next-step line (WP5) must read grievances only through the existing access functions, so neither can widen it.

## 7. Decisions needed from the owner

| # | Question | Recommendation |
|---|---|---|
| D1 | When no Verifier covers a task, may Management verify it? | Yes, never the assignee. Until then, grant a company-wide Verifier today. |
| D2 | Should the menu follow HR-ops grants instead of CRM `hr:read`? | Yes. It is the only way Department Heads and Verifiers on non-HR roles find their work. |
| D3 | Should auditors get read-only `recruit:read` so hiring links open? | Yes, read-only. Otherwise correct the guide and show candidate codes only. |
| D4 | Should a Department Head raise a hiring request without an ATS opening (HR turns it into one)? | Yes, as a "Request a hire" form. Built after release 2 unless the owner wants it inside. |
| D5 | HR Executives and Recruiters land on My HR view instead of the task list? | Yes. |
| D6 | Ship the regrouped menu behind a new `ux_v2` switch (off by default, a new `HrOpsFlag` row) or directly? | Behind the switch for WP1, WP2 and WP4, so it can be turned back in seconds. WP0, WP3, WP6 and WP7 ship directly as fixes. |

## 8. Risks and how they are handled

- **People already know the current menu.** The old URLs keep working (`/hr-ops/approvals` redirects, every page stays where it is). Only the grouping and labels change. A one-line notice goes to HR-ops users on release day (in-app only).
- **Menu logic in two systems.** The capability function is pure and tested per role. The page-level server checks don't change, so a menu mistake can show or hide an entry but never grant access.
- **Visual drift.** No new components. Tile colours come from existing hues. Screenshots before merge, per the owner's rule.
- **Live data.** No package rewrites records. WP7's department id is a new nullable column, filled going forward, with the old text match as fallback. Rehearse it on the production-schema copy first, as for every phase.
- **Cost.** One agent, in sequence, one PR per package. No multi-agent rounds without a separate yes.
