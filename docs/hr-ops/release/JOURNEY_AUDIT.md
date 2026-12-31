# HR-ops journey audit (read-only, 22 Dec 2026)

Branch `hr-ops/phase-6-dashboards`. Method: I followed each role's daily path through the code, starting from the sidebar (`src/config/navigation.ts`) or My Work. For each step I traced the page, the server action, the notification it sends, and the link back. No code was run. There was no browser, no database and no `tsc`.

Background that applies to every role:

- Middleware lets any internal role open `/hr-ops/*`, because no route permission is set for it. CRM permissions still gate `/people` (`hr:read`), `/recruitment` (`recruit:read`) and `/performance` (`performance:read`). See `src/lib/permissions.ts:1352`, `:1353` and `:1398`.
- The whole "HR accountability" menu group needs `hr:read` (`navigation.ts:430-456`). Only these CRM roles hold `hr:read`: ADMIN, FINANCE, HR_MANAGER, HR_EXECUTIVE, AUDITOR and SUPER_ADMIN. Department heads (SALES_HEAD, OPERATIONS_HEAD and so on), reporting managers and staff do not. They only see **My HR view** (`navigation.ts:479`) and **My Work**.
- HR-ops roles come from `HrOpsRoleGrant`, not from CRM roles. A person can hold an HR-ops grant and still see none of its menu items.

Legend: **OK** means it works as the user would expect. **ISSUE** means it breaks, dead-ends, contradicts something else, or the guide is wrong.

---

## 1. Ordinary employee with an HR task

1. **OK.** A notification says "New task assigned" and links to `/hr-ops/tasks/{id}` (`hr-ops-task.actions.ts:82`). The page opens: `taskAccess` gives the assignee canView.
2. **OK.** My Work → **My HR tasks** card lists open tasks. The links go to `/hr-ops/tasks/{id}` (`my-work/page.tsx`, `listMyOpenHrTasks`).
3. **OK.** Acknowledge, Start, Waiting for information, Blocked and Submit for verification all go through `run()` in `tasks/[id]/_components/hr-task-detail.tsx`, which shows a toast and refreshes the page. The labels match USER_GUIDE_EMPLOYEE.
4. **ISSUE (blocker).** After Submit for verification, only VERIFIER grant holders are notified (`hr-ops-task.actions.ts:436`). If nobody holds a VERIFIER grant, nobody is told. The task then sits in SUBMITTED for good, because management cannot verify a task (`task-machine.ts:135`). The page just says "Waiting for the verifier."
5. **OK.** For an overdue task, "Explain the delay" opens a 7-question form (`hr-ops-followup.actions.ts` `submitDelayExplanation`). A proposed new date files an extension request, and management is notified.
6. **ISSUE (low).** The extension request box still shows while an explanation is owed (`hr-ops-task.actions.ts:242`, `hr-task-detail.tsx`). The server refuses it with a clear message (`:552`), but the UI offers something the server won't allow.
7. **ISSUE (medium).** If the task is reassigned, the previous assignee gets "Task reassigned to someone else" with a link to `/hr-ops/tasks/{id}` (`hr-ops-task.actions.ts:648`). They can no longer open that task, so they see "Task not found, or you don't have access to it."
8. **OK.** Checklists and EOD are reached from the My Work **My HR today** card (`/hr-ops/checklists`, `/hr-ops/eod`). Completing an item or a report shows a toast and refreshes.
9. **OK.** An integrity flag about the employee sends a notification linking to `/hr-ops/integrity?flag=id` (`integrity-scan.ts:44,215`). The page loads that flag (`integrity/page.tsx:32`), and the "Explain" button shows only for the person concerned (`flag-list.tsx:55`). The result notification uses the same link (`hr-ops-integrity.actions.ts:143`).
10. **OK.** On their scorecard (link from the monthly notice), the person can dispute or explain on a stored month only (`scorecard-view.tsx:140`). The decision comes back as a notification linking to `/hr-ops/scorecard?month=` (`hr-ops-scorecard.actions.ts:282`).
11. **OK.** A new joiner's feedback request links to `/hr-ops/reviews?feedback=N`. The page shows the form when that milestone is owed (`reviews/page.tsx`).
12. **ISSUE (low).** **My HR view** (`/hr-ops/me`) always shows buttons for HR dashboard, Recruitment, Attention and Reports (`_components/dashboard-links.tsx:6-12`, used at `me/page.tsx:25`). Ordinary staff who click them get redirected or a "Not available" page.

## 2. HR Executive (checklist, EOD, tasks)

1. **OK.** The sidebar "HR accountability" group is visible (HR_EXECUTIVE holds `hr:read`). The HR dashboard redirects to `/hr-ops/tasks` if the person isn't a dashboard reader (`hr-ops/page.tsx:32`). That redirect sits outside try/catch, which is correct.
2. **OK.** Checklists: complete an item with evidence. VERIFIER, MANAGEMENT and CEO are notified with a link to `/hr-ops/checklists` (`hr-ops-checklist.actions.ts:274`). A rejection notifies the owner (`:313`). Management can verify checklists (`access.ts` `ownedAccess.canVerify`), so the checklist flow has a fallback even though tasks don't.
3. **OK.** EOD: submit, then add corrections. Reminder and escalation links go to `/hr-ops/eod?day=` (`eod-runner.ts:62,66,85`).
4. **ISSUE (low).** If `/hr-ops/eod?day=` is opened for a day more than 7 days back (for example, a drill link from `EodDue` in `scorecard-links.ts`), the page contradicts itself. `getMyEod` clamps the day to today−7..today (`hr-ops-eod.actions.ts:96`), but `getEodDay` takes any past day (`:215`). The header shows one day (`eod/page.tsx:53`) and the team card shows another (`:85`).
5. **OK.** Tasks list and detail: same as role 1. "Submit for verification" has the same blocker as role 1, step 4.
6. **OK.** Approvals (`/hr-ops/approvals`) has an e-mail switch (`EmailSwitch`). It has local state, so the toggle visibly updates.
7. **ISSUE (low).** `setMyHrOpsEmail` revalidates `/hr-ops/settings` (`hr-ops-followup.actions.ts:186`), but the switch lives on `/hr-ops/approvals`. The cached approvals page (30 s `staleTimes`, `next.config` line 75) can show the old value after navigating away and back.
8. **ISSUE (low).** "HR-ops settings" shows in the menu for everyone with `hr:read` (`navigation.ts:455`). The page refuses anyone who isn't unscoped CEO or Management with "Only management can change HR-ops settings."

## 3. HR Head (assign, verify, recruitment, scorecard, records)

1. **OK.** Assign: the New task dialog on `/hr-ops/tasks` is offered when `canAssign` (CEO, MGMT or HR_HEAD anywhere). The assignee is notified (`hr-ops-task.actions.ts` `createHrTask`).
2. **ISSUE (high).** Verify: the HR Head cannot verify a task unless they also hold VERIFIER (`task-machine.ts:135`). The approval centre lists verifications only to verifiers (`hr-ops-followup.actions.ts:136`). USER_GUIDE_HR and USER_GUIDE_MANAGEMENT describe checking finished work, but no fallback role exists for tasks.
3. **OK.** Recruitment accountability (`/hr-ops/recruitment`) is in the menu. Requisition detail actions (`requisition-actions.tsx:62-80`) match the server checks: canWork for JD finalised and Published, management for hold, resume and cancel, canDecide for approve and decline.
4. **ISSUE (medium).** Raising a requisition needs an existing ATS opening that is IN_PROGRESS or ON_HOLD and has no requisition yet (`hr-ops-recruitment.actions.ts:293-306`). The department is matched from the opening's free-text `department` field via `departmentForOpening` (`:306`). If the text doesn't match a department, the department is null, and a Department-Head grant then doesn't cover the opening.
5. **ISSUE (low).** Candidate links on a requisition go to `/recruitment/candidates/{id}` (`recruitment/[id]/page.tsx:99,136`). Those need `recruit:read`. HR Heads on HR_MANAGER have it; anyone else gets `/not-authorized`.
6. **OK.** Scorecard (`/hr-ops/scorecard`) lets the HR Head view, recalculate, and take a snapshot if they are management (`scorecard-view.tsx:212`). Deciding disputes is management only, never the person scored (`:273`, `hr-ops-scorecard.actions.ts:271`).
7. **OK.** Records (`/hr-ops/records`): `canRecordHrFacts` per company. Refusals give a reason. Proof download is also allowed for AUDITOR (`hr-ops-records.actions.ts:249`).
8. **OK.** Recruitment costs: the amount is a Prisma Decimal, converted with `Number()` before it reaches the client (`hr-ops-reports.actions.ts:226`, `dashboard-data.ts:575`). The form sends a number, and the server stores it with `toFixed(2)` (`:256`).

## 4. Recruiter

1. **OK.** Requisitions owned by the recruiter show "JD finalised" and "Published" steps, and "Explain" on their own delay flags (`recruitment/[id]/page.tsx:123`).
2. **OK.** Delay flags notify the owner with a link to `/hr-ops/recruitment/{id}` (`server/recruitment.ts:721`). Escalations go to the manager, then MGMT, then CEO.
3. **OK.** "Assign evaluator" notifies the evaluator with a link to My part in hiring (`hr-ops-recruitment.actions.ts:763`).
4. **ISSUE (low).** When an offer or stage-skip approval is decided, the requester gets a link to `/recruitment/candidates/{id}` (`hr-ops-recruitment.actions.ts:718`). That works for HR_EXECUTIVE and HR_MANAGER, which hold `recruit:read`. A recruiter on any other CRM role lands on `/not-authorized`.
5. **OK.** "Blocked — nobody unconflicted can decide" goes to the requester with a link to `/hr-ops/recruitment/approvals` (`server/recruitment.ts:776`).

## 5. Department Head (requisition, approvals, interviews)

1. **ISSUE (high).** The Department Head can't find requisitions at all. There is no menu entry, because `/hr-ops/recruitment` needs `hr:read` (`navigation.ts:449`). Raising one also needs an ATS opening that a Department Head can't create (no `recruit:write`, `hr-ops-recruitment.actions.ts:293-306`). The free-text department match (role 3, step 4) can still lock them out.
2. **ISSUE (medium).** **My part in hiring** (`/hr-ops/recruitment/my-part`) has no menu entry anywhere. It is reachable only from the My Work "Hiring" card, which is hidden when the count is 0, or from a notification. USER_GUIDE_MANAGEMENT.md:111 tells Department Heads to "open … **My part in hiring**".
3. **OK.** Approval requests notify approvers with a link to My part (`hr-ops-recruitment.actions.ts:959`). Overdue reminders use the same link (`server/recruitment.ts:773`). Deciding uses `Decide` in `my-part.tsx`, which shows a toast and refreshes.
4. **OK.** An interviewer who owes feedback gets a link to My part (`server/recruitment.ts:755`). The page lists owed interviews.
5. **ISSUE (medium).** The same person sees two different hiring counts. My Work shows "Hiring: N" from `getMyRecruitmentPartCount` (`hr-ops-recruitment.actions.ts:1348`: approvals, owed interviews, undeclared evaluations). The approvals page shows "Recruitment: M" from `getRecruitmentQueueCount` (`:677`: requisitions, decidable approvals, conflicts, evaluators needed). They count different things.
6. **ISSUE (medium).** Candidate links (`recruitment/[id]/page.tsx:99`, `scorecard-links.ts` `RecCandidate`) and the "ATS opening" button (`recruitment/[id]/page.tsx:38`) need `recruit:read`, which Department Heads don't have. Every one of them opens `/not-authorized`.

## 6. Reporting manager

1. **OK.** **My HR view** is in every user's menu. It shows the team list, links to `/hr-ops/people/{id}`, and a scorecard link with `?employee=&month=` that matches the scorecard page parameters (`_components/individual-body.tsx`).
2. **OK.** The HR dashboard allows reporting managers through `canSeeHrDashboard`. It is reached by the My HR view button, since it isn't in their menu.
3. **OK.** A missing EOD escalates to the reporting manager with a link to `/hr-ops/eod?day=` (`eod-runner.ts:62`). `ownedAccess` covers managed employees, so the team card shows.
4. **OK.** New-employee reviews notify the reporting manager with a link to `/hr-ops/reviews?review=id` (`server/hire-reviews.ts:132`). The page has no menu entry for managers, but the link works and submission is allowed for the owner (`hr-ops-reviews.actions.ts:198`).
5. **ISSUE (medium).** Drill-down record links on the dashboard and individual view go to pages gated by CRM permissions: `Employee` → `/people/{id}`, `Regularization` → `/people/attendance/regularizations` (both need `hr:read`), and `KraScorecard` → `/performance/kra/{id}` (needs `performance:read`) (`scorecard-links.ts:35-45`). Managers without those permissions hit `/not-authorized`.

## 7. Management / CEO

1. **OK.** Attention panel (`/hr-ops/attention`): each item shows its rule, impact, explanation, recommendation and action links (`_components/attention-list.tsx`). Auditors get no actions.
2. **ISSUE (blocker, same root cause as role 1 step 4).** A PENDING_APPROVALS item for a task verification says "No verifier assigned" and recommends "Grant the Verifier **or Management** role" (`dashboards.ts:2105-2121`). Its "Approve or decline" button opens `/hr-ops/approvals` (`scorecard-links.ts:66-68`). Management can't verify there, and verifications aren't listed for them (`hr-ops-followup.actions.ts:136`). Granting Management does nothing for task verifications, because `dashboard-data.ts:629` counts VERIFIER only.
3. **ISSUE (high, docs).** USER_GUIDE_MANAGEMENT.md:21 says: "Until a Verifier is named, finished tasks wait for management to check them." The code contradicts this (`task-machine.ts:135`). RUNBOOK.md:89 lists Verifier among the "other grants" without saying it must be granted before the tasks flag is switched on.
4. **OK.** Deadline requests reach management by notification and appear in the approval centre (`hr-ops-followup.actions.ts:133-134`). Decide and reassign are offered only to management (`hr-ops-task.actions.ts:243-244`).
5. **ISSUE (low).** If the approval centre is empty, the approvals page shows "Nothing waiting for you" (`approvals/page.tsx:37`), and just below it says "Recruitment: N items waiting for you" (`:62`).
6. **OK.** Requisition decisions: the "raised" notification links to `/hr-ops/recruitment/approvals`. Approve and decline on the detail page show toasts. The owner is notified with a link to the requisition (`hr-ops-recruitment.actions.ts:332,375`).
7. **OK.** Disputes: the notification links to `/hr-ops/scorecard?employee=&month=` (`hr-ops-scorecard.actions.ts:245`). The decide control shows only to management who didn't raise it (`scorecard-view.tsx:273`). Upholding a dispute writes a new revision.
8. **OK.** Integrity: HIGH flags notify management at once and the rest go into a digest (`integrity-scan.ts:203-217`). Review is allowed for management except the person concerned (`hr-ops-integrity.actions.ts:117-121`). "Run scan" shows only to admins.
9. **OK.** Reports: the list, a single report, CSV export and save-run (admin only). Scheduled deliveries link to `/hr-ops/reports/{key}?range=` (`reports.ts:456-459`). A schedule with no recipients raises an admin alert (`report-jobs.ts:303-309`).
10. **OK.** Settings (unscoped CEO or MGMT only): grants, flags and rules. Each action reports its result.

## 8. Auditor

1. **OK.** The menu is visible (AUDITOR holds `hr:read`). The attention panel is read-only, with no action buttons. Auditors see integrity flags for their companies, see report runs, and can download records proof (`hr-ops-records.actions.ts:249`).
2. **ISSUE (medium).** USER_GUIDE_MANAGEMENT.md:118 says auditors can read hiring records. Auditors don't hold `recruit:read`, so every candidate link (`/recruitment/candidates/...`) and every "ATS opening" link returns `/not-authorized`.
3. **ISSUE (low).** "HR-ops settings" and "HR tasks → New task" appear in the auditor's menu and pages but are refused or hidden. The settings case is the same as role 2, step 8.

---

## Runtime-trap sweep (traps CI cannot catch)

| Trap | Result |
|---|---|
| `searchParams` / `params` not plain objects (Next 16) | Fixed for the dashboards (`plainQuery`, `hr-ops-dashboard.actions.ts`). Every page awaits `searchParams`. Typed-parameter pages (eod `day`, reviews `review`/`feedback`, integrity `flag`, scorecard `employee`/`month`) receive an array if a parameter is repeated. Each one falls back safely; none crashes. **OK** |
| Date objects crossing to client components | React 19 serialises Date. The filter `asOf` passed to FilterBar is fine. Most actions send ISO strings. **OK** |
| Decimal / BigInt reaching the client | `RecOffer.ctc`, `RecRequisition.ctcBandMax` and `HrRecruitmentCost.amount` are all converted with `Number()` (`hr-ops-recruitment.actions.ts` detail/panel, `hr-ops-reports.actions.ts:226`, `dashboard-data.ts:575`). **OK** |
| `"use server"` files exporting non-async values | None. Every non-type export in `src/actions/hr-ops-*.actions.ts` is an `export async function`. **OK** |
| Client components importing server-only modules | The `@/lib/hr-ops/*` modules imported by `"use client"` files (`recruitment.ts`, `reports.ts`, `scorecard.ts`, `scorecard-links.ts`, `labels.ts`, `checklist.ts`, `access.ts`, `statutory.ts`, `quality-of-hire.ts`) import no Prisma or server modules. **OK** |
| `redirect()` inside try/catch | The only redirects are `hr-ops/page.tsx:29,32`, `open/page.tsx:22` and `my-work/page.tsx:18`, all outside try. **OK** |
| `revalidatePath` on the wrong path | `setMyHrOpsEmail` revalidates `/hr-ops/settings` but the switch is on `/hr-ops/approvals` (`hr-ops-followup.actions.ts:186`). **ISSUE (low)** |
| Forms whose result is never shown | None found. Every mutation in tasks, checklists, EOD, integrity, scorecard, recruitment, costs and reports uses a toast and `router.refresh()`. **OK** |
| Notification links that 404 or `/not-authorized` for their recipient | The reassign notice (`hr-ops-task.actions.ts:648`). The candidate link (`hr-ops-recruitment.actions.ts:718`). Drill-down `refLink`s to `/people`, `/performance` and `/recruitment` (`scorecard-links.ts:35-45`). **ISSUE**. These depend on how each live user's grants and CRM roles combine, so tests can't see them. |

---

## Ranked issues and fixes

| # | Sev | Where | Issue | Fix |
|---|---|---|---|---|
| 1 | blocker | `task-machine.ts:135`, `hr-ops-task.actions.ts:436`, `hr-ops-followup.actions.ts:136` | With no VERIFIER grant, submitted tasks never complete and nobody is told. | Before switching on `tasks`, grant the MD VERIFIER (company-wide), and add it to the RUNBOOK as a go-live check. In code: when no VERIFIER covers the task, let CEO/MANAGEMENT act as verifier (not the assignee) and notify them on submit. |
| 2 | high | `USER_GUIDE_MANAGEMENT.md:21`, `RUNBOOK.md:89` | The guide promises a management fallback that the code doesn't have. | Fix the guide, or implement fix 1. Make the VERIFIER grant a mandatory RUNBOOK step. |
| 3 | high | `dashboards.ts:2120`, `scorecard-links.ts:66-68` | The attention item says "grant Verifier **or Management**", then sends management to an approvals page with nothing to approve. | Say "Grant the Verifier role", or fix 1. |
| 4 | high | `navigation.ts:449`, `hr-ops-recruitment.actions.ts:293-306` | A Department Head can't find or raise requisitions: no menu entry, an ATS opening is required, and department matching is free text. | Add a menu item gated on the HR-ops grant (or no permission, with the page checking), or let a Department Head raise from a request that HR turns into an opening. Map the opening's department by id. |
| 5 | medium | `navigation.ts` (missing), `USER_GUIDE_MANAGEMENT.md:111` | "My part in hiring" has no menu entry. | Add it under "My HR" with `permissions: []`, next to My HR view. |
| 6 | medium | `hr-ops-task.actions.ts:648` | The reassign notice links to a task the old assignee can't open. | Send it without a link (or link to `/hr-ops/tasks`), or keep read access for prior assignees. |
| 7 | medium | `scorecard-links.ts:35-45`, `recruitment/[id]/page.tsx:38,99,136` | Record links go to `/people`, `/performance` and `/recruitment`, which managers, Department Heads and auditors can't open. | Check the viewer's CRM permission when building the link: show plain text without it, or point to an HR-ops read-only view. |
| 8 | medium | `hr-ops-recruitment.actions.ts:677` vs `:1348` | My Work "Hiring: N" and the approvals page "Recruitment: M" disagree. | Use one count function, or label each with what it counts. |
| 9 | medium | `USER_GUIDE_MANAGEMENT.md:118` | Auditors are told they can read hiring records, but they lack `recruit:read`. | Grant AUDITOR `recruit:read` (read-only) or correct the guide. |
| 10 | low | `hr-ops-recruitment.actions.ts:718` | The approval-decided link needs `recruit:read`. | Link to `/hr-ops/recruitment/my-part` or the requisition instead. |
| 11 | low | `approvals/page.tsx:37` vs `:62` | "Nothing waiting for you" appears above "N recruitment items waiting". | Show the empty state only when the recruitment count is also 0. |
| 12 | low | `hr-ops-eod.actions.ts:96` vs `:215` | The EOD page shows different days in the header and the team card for days more than 7 back. | Clamp the same way in both, or show "older than 7 days — read only". |
| 13 | low | `hr-ops-followup.actions.ts:186` | `revalidatePath` targets the wrong page. | Revalidate `/hr-ops/approvals`. |
| 14 | low | `_components/dashboard-links.tsx:6-12` | Buttons lead to pages the viewer can't use. | Pass in viewer capabilities and hide those buttons. |
| 15 | low | `navigation.ts:455` | Settings is shown to all `hr:read` users and refused for most. | Gate it on an admin check, or keep it and change the refusal to name who to ask. |
| 16 | low | `hr-ops-task.actions.ts:242` | The extension box is offered while an explanation is pending. | Add `!explanationPending` to `can.requestExtension`. |
| 17 | low | `checklists/_components/checklist-board.tsx:256` | Management with no items of their own and nothing to verify sees an almost empty page. | Add an empty state that links to the team view and templates. |
