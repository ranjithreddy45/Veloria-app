# HR-ops security review: access by role

Phase 7 deliverable (spec 2.1, AC 14). Written 21 Dec 2026 against `hr-ops/phase-5-scoring` @ 9e9549a1 plus its working tree. This is a code-reading review. Nothing was run against a database. Phase 6 (dashboards, reports, exports) is not built: its column is **pending Phase 6**, with the readers planned in PHASE6_DESIGN.md.

## 1. How access is decided

- **Grants.** Roles are rows in `HrOpsRoleGrant`: `CEO`, `MANAGEMENT`, `HR_HEAD`, `HR_EXECUTIVE`, `RECRUITER`, `DEPARTMENT_HEAD`, `AUDITOR`, `VERIFIER`, `POSH_COMMITTEE`. Each grant is optionally scoped to a company, department and location.
  - A grant covers a record only if every scope it names matches (`access.ts:grantCovers`).
  - An unscoped grant covers every company.
- **Derived roles.** "Reporting manager" comes from `Employee.reportingManagerId`, direct or indirect (`access.ts:reportsOf` → `Viewer.managedEmployeeIds`). "Employee" means a login linked to an `Employee` row.
- **Where the viewer is built.** `server/context.ts:buildContext`, on every request. CRM permissions do not widen HR-ops power (D6), with the recruitment exceptions in finding S-5.
- **CEO and Management** are identical in `access.ts` (`MANAGEMENT_ROLES`). The CEO grant differs only as the top escalation level and in the approver pool (D63).
- **Super Admin.** The CRM Super Admin administers HR-ops only while nobody holds an unscoped CEO/Management grant (`access.ts:canAdministerHrOps`, D29).
- **Module actions** first check sign-in and their module switch (`start()` in each `src/actions/hr-ops-*.actions.ts`). The settings and grant actions check sign-in and `canAdministerHrOps` instead, because they are what turns the switches on.
- **Pages** under `src/app/(dashboard)/hr-ops/` call only these actions; none queries the database itself. `middleware.ts` lets any internal staff role into `/hr-ops`. The menu is shown on CRM `hr:read` only (visibility, D27).
- **No other way in.** There are no HR-ops API routes and no exports yet. Notification links point at the same pages, so a link grants nothing.
- **Database guards** (`db-guards.ts`) back the "never by the person concerned", "decided once" and "no backdating" rules underneath the actions.

## 2. Matrix

R = read, W = act or record, A = approve or decide. "co" = the companies the grant covers. "team" = people who report to them. "own" = their own records. — = no access.

| Role | Tasks | Follow-up (explanations, approval centre, rules) | Checklists | End-of-day | Recruitment | Scorecard | Integrity | Hire reviews | HR records | Dashboards / reports |
|---|---|---|---|---|---|---|---|---|---|---|
| **CEO** | R co · W assign, reassign, cancel, comment · A extensions, reopen completed | R approval centre · W rules, calendars, message log (unscoped grant) · A extensions | R co · W templates, items, settings (unscoped); recurring tasks · A verify (not own) | R co · W append correction | R co · W raise, hold/resume/cancel, owner, evaluator, conflict review · A requisitions, skip, budget, above-band, offer letter | R co incl. shadow rating · W snapshot, settings (unscoped) · A disputes | R co · W scan now (unscoped) · A review flags | R co, quality analysis, feedback comments · W submit when no manager | R/W filings, notices, payroll corrections, grievances, exit type (+ one correction), probation · A probation | pending Phase 6 (all dashboards, attention panel, all reports) |
| **Management** | same as CEO | same as CEO | same as CEO | same as CEO | same as CEO | same as CEO | same as CEO | same as CEO | same as CEO | pending Phase 6 (same as CEO) |
| **HR Head** | R co · W assign co; own tasks · A — | W own explanations, extension requests · A — | R co · W own items (seeded owner role), recurring tasks co · A — | W own report · R co | R co · W raise, work candidates, steps, owner change, bench roles · A offer letter | R/W own (disputes, explanations) · A — | R/W own flags (explain once) | R co, quality analysis, feedback comments · W only as reporting manager | R/W filings, notices, payroll corrections, grievances, exit type, probation end · A probation | pending Phase 6 (HR and recruitment dashboards, most reports, no attention panel) |
| **HR Executive** | R/W own (as assignee) | W own explanations, extension requests | R/W own items, if a checklist names this role | W own report (default writer) | R co · W raise, work candidates, own requisitions, bench entries | — (not scored, Q33) | R/W own flags | — unless reporting manager | R/W filings, notices, exit type (first entry), probation end; payroll corrections only with CRM `hr:payroll` · no grievances | pending Phase 6 (weekly recruitment report) |
| **Department Head** (grant with its department) | team only (as reporting manager) | — | — | — | R/W raise and read their own department's requisitions (S-7 fixed) · A department-head offer approvals for their department, on My part in hiring | — | R/W own flags | as reporting manager | — | pending Phase 6 (counts only; department manpower report) |
| **Reporting manager** (org chart) | R team · W — | — | R team | R team | as interviewer: scorecards on My part | R team (incl. the HR Head's manager) | — | R team · W submit reviews they own · sees new employee's 3 ratings, not the comment | — | pending Phase 6 (team view) |
| **Auditor** | R co, no changes | — | R co | R co | R co | R co incl. shadow rating | R co | R co, quality analysis | R filings, notices, exits, probation · no grievances, no payroll corrections | pending Phase 6 (read-only; attention panel "Open" only) |
| **Verifier** | R co · W comment · A complete or send back (never own) | R approval centre (verifications) | R co · A verify (never own) | R co | R co | — | — | — | — | pending Phase 6 |
| **Ordinary employee** | R/W own tasks | W own delay explanation, own email preference | — | — | as interviewer, evaluator or approver: My part in hiring | — | R/W own flags | W own feedback at day 30 and 90 · never sees their own review | — | pending Phase 6 (own view, spec 10.4) |
| **POSH committee** | — | — | — | — | — | — | — | — | R/W/close POSH complaints of co only | pending Phase 6 (POSH grievance item, committee only) |

Recruiter (not asked for) = HR Executive for recruitment, and nothing else.

## 3. The server check behind each cell

File paths are relative to `src/`. "start" means sign-in plus the module switch.

### Tasks: `actions/hr-ops-task.actions.ts` (switch `tasks`)
- **Read.**
  - `listHrTasks` scopes in the query (`visibleWhere`), then filters with `access.ts:taskAccess().canView`.
  - `getHrTask` and `getHrTaskAttachment` check through `loadTaskFor` → `taskAccess`. canView = assignee, assigner, manager of the assignee, or `READ_ALL_ROLES` (CEO, Management, HR Head, Verifier, Auditor) for the task's company, department and location.
- **Assign.** `createHrTask` and `reassignHrTask` use `canAssignTasks` (CEO/Management/HR Head) for the task's company **and** the assignee's company. Reassign also needs `actor.isManagement`.
- **Status.** `changeHrTaskStatus` checks `taskAccess` + `task-machine.ts:checkTransition`:
  - only the assignee moves their own work;
  - only a Verifier who is not the assignee completes or sends back;
  - only management reopens a completed task;
  - assigner or management cancels;
  - an auditor is refused (`isAuditorOnly`).
- **Assignee only:** `postHrTaskUpdate`, `addHrTaskEvidence` (file checked by its bytes, `evidence.ts`), `requestHrTaskExtension`.
- **Management or Verifier:** `addHrTaskComment`.
- **Management, not the requester:** `decideHrTaskExtension`.
- **Database.** `hr_task_guard`, `hr_task_extension_guard`, `hr_ops_append_only` (history).

### Follow-up: `actions/hr-ops-followup.actions.ts` (switch `tasks`)
- `submitDelayExplanation`: `taskAccess().actor.isAssignee` only.
- `getApprovalCentre`:
  - extensions filtered to `actor.isManagement` and not the requester;
  - verifications filtered to `actor.isVerifier`.
- `getHrOpsRules`, `saveHrOpsRule`, `setEmployeeCalendar`: `admin()` → `canAdministerHrOps`, an unscoped CEO/Management grant (D36).
- `setMyHrOpsEmail`: any signed-in user, for their own preference only. Escalations ignore it.
- `listMyOpenHrTasks`: the viewer's own `employeeId` only.
- Switches, grants, categories, calendars: `actions/hr-ops-admin.actions.ts:admin()` → `canAdministerHrOps`.
  - `grantHrOpsRole` refuses self-grants, except the very first Management/CEO grant.
  - `revokeHrOpsRole` refuses removing the last administrator.

### Checklists: `actions/hr-ops-checklist.actions.ts` (switch `checklists`)
- **Read.** `getMyChecklist`, `getTeamChecklist`, `getChecklistAttachment` check `access.ts:ownedAccess().canView`: the owner, their managers, or `READ_ALL_ROLES` for the company. Team listing is also scoped by `readableCompanies`.
- **Complete.** `completeChecklistItem`: `ownedAccess().isOwner`.
- **Verify.** `verifyChecklistItem`: `ownedAccess().canVerify`, meaning Verifier/CEO/Management for the company and not the owner.
- **Missed day.** `explainMissedDay`: the viewer's own `employeeId` only.
- **Templates.** `saveChecklistTemplate`, `saveChecklistItem`, `saveChecklistSettings`: `admin()` → `canAdministerHrOps`.
- **Recurring tasks.** `saveRecurringTask`: `canAssignTasks` for both the company and the assignee's company.
- **Database.** `hr_checklist_instance_guard`.

### End-of-day: `actions/hr-ops-eod.actions.ts` (switch `eod`)
- **Submit.** `submitEod` requires:
  - the viewer's own employee record;
  - a grant in `eod.roles`;
  - the day due on their calendar.

  The content is filled on the server.
- **Read.** `getEodReport` and `getEodDay` go through `reportView`/`ownedAccess().canView`.
- **Correct.** `appendEodCorrection`: `canAppend` = owner or management.
- **Database.** `hr_eod_report_guard` (locked on submit); `HrEodAppendix` is append-only.

### Recruitment: `actions/hr-ops-recruitment.actions.ts` (switch `recruitment`) and the ATS hooks in `lib/hr-ops/server/recruit-hooks.ts`
- **Read.**
  - `getRequisitions` lists by `recruitCompanies`.
  - `getRequisitionDetail` checks `access.ts:requisitionAccess().canView`.
  - `getCandidateHrPanel` checks `canReadFor`: CRM `recruit:read`, or a company-wide `RECRUIT_READ_ROLES` grant.
  - Pay is shown only per `access.ts:canSeeOfferPay`.
- **Raise.** `raiseRequisition` → `canRaiseRequisition`.
- **Decide.** `decideRequisition` → `isMgmtFor` and not the raiser.
- **Hold, resume, cancel.** `changeRequisitionState` → `isMgmtFor`.
- **Steps.** `setRequisitionStep` → `requisitionAccess().canWork`.
- **Owner.** `setRequisitionOwner` → management or HR Head.
- **Delay explanations.** `explainDelay`: the requisition owner only.
- **Approvals.** `decideRecApproval` → `server/recruitment.ts:approversFor`. That function takes the roles per kind from `lib/hr-ops/recruitment.ts` (`SKIP_STAGE`, `OFFER_BUDGET`, `OFFER_ABOVE_BAND`: CEO/Management; `OFFER_DEPT_HEAD`: that department's head, falling back to management; `OFFER_LETTER`: HR Head/Management). It then removes the conflicted and the requester, and adds `fairHiringCheck`.
- **Conflicts and evaluators.** `reviewConflict`, `assignEvaluator`, `revokeEvaluator`: `isMgmtFor`; not the matched person; not conflicted on the candidate.
- **Candidate work.**
  - `moveCandidateStage`, `updateCandidateHiringRecord`, `addToBench`, `removeFromBench`: `canWorkFor` + `fairHiringCheck`.
  - `submitScorecard`: the interviewer only + `fairHiringCheck`.
  - `declareRelationship`: readers or people taking part.
- **Settings.** `saveBandPolicy`, `saveRecruitmentSettings`: `admin()`. `saveBenchRole`: CEO/Management/HR Head for the company.
- **My part.** `getMyRecruitmentPart`: the viewer's own items only.
- **Database.** The `rec_*_guard` triggers (raiser ≠ approver, decided once, append-only history).

### Scorecard: `actions/hr-ops-scorecard.actions.ts` (switch `scorecard`)
- **Read.** `getScorecardIndex`, `getScorecard`, `recalculateScorecard` check `access.ts:scorecardAccess().canView`: the subject, CEO/Management for the company (never on their own), Auditor, or the subject's managers. The shadow rating goes only to management or an auditor who is not the subject.
- **Disputes.** `raiseScoreDispute`: `isSubject` only, and the record must be in the snapshot. `decideScoreDispute`: `isManagement` (excludes the subject) and not the raiser.
- **Snapshot.** `takeScorecardSnapshot`: `isManagement`.
- **Settings.** `getScorecardSettings`, `saveScorecardVersion`, `saveScorecardSettings`: `canAdministerHrOps`.
- **Database.** `hr_score_dispute_guard` (neither the raiser nor the subject decides). Snapshots are append-only.

### Integrity: `actions/hr-ops-integrity.actions.ts` (switch `integrity`)
- **Read.** `listIntegrityFlags` lists by `companiesHolding(CEO, Management, Auditor)`, then `access.ts:integrityAccess().canView`: the subject, management, or an auditor.
- **Explain.** `explainIntegrityFlag`: the subject only, once.
- **Review.** `reviewIntegrityFlag`: `canReview` = management, not the subject.
- **Scan now.** `runIntegrityScanNow`: `canAdministerHrOps`.
- **Database.** `hr_integrity_flag_guard`.

### Hire reviews: `actions/hr-ops-reviews.actions.ts` (switch `hire_reviews`)
- **Read.** `getReviewsHome` and `getHireReview` check `access.ts:hireReviewAccess().canView`: never the new employee; otherwise the owner, CEO/Management/HR Head/Auditor for the company, or the hire's managers. The new employee's comment goes only to CEO/Management/HR Head (`canSeeFeedbackComment`).
- **Submit.** `submitHireReview`: `canSubmit` = the owning reporting manager, or management when there is none; never the employee.
- **Correct.** `addReviewCorrection`: the submitter or owner.
- **Feedback.** `submitNewHireFeedback`: the viewer's own employee record, only for a milestone asked of them.
- **Quality of hire.** `getQualityOfHire`: `companiesHolding(CEO, Management, HR Head, Auditor)`.
- **Database.** `hr_hire_review_guard` (locked on submit).

### HR records: `actions/hr-ops-records.actions.ts` (switch `scorecard`)
- **Read.** `getRecordsPage`:
  - companies by `canRecordHrFacts` (CEO, Management, HR Head, HR Executive), or Auditor (read);
  - grievances of type GENERAL/DISCIPLINE by `canSeeGrievances` (CEO, Management, HR Head);
  - POSH by `canSeePosh` (POSH committee only);
  - payroll corrections by `canPayroll`.
- **Filings, notices, probation end.** `addStatutoryFiling`, `markFilingFiled`, `recordStatutoryNotice`, `setProbationEnd`: `canRecordHrFacts`.
- **Payroll corrections.** `recordPayrollCorrection`: `canPayroll` = `canRecordHrFacts` and (CRM `hr:payroll` or CEO/Management/HR Head).
- **Grievances.** `recordGrievance` and `closeGrievance` use `canSeeGrievances`; POSH uses `canSeePosh`.
- **Exit type.** `setExitType` uses `canRecordHrFacts`; a correction needs management.
- **Probation decision.** `decideProbation`: CEO/Management/HR Head.
- **Database.** `hr_grievance_guard`, `hr_statutory_filing_guard`, `hr_exit_detail_guard`, `hr_probation_guard`.

### Dashboards and reports: pending Phase 6
Not built. The planned rules are in PHASE6_DESIGN.md §1:
- `canSeeFact` per metric;
- the attention panel for CEO/Management, read-only for the Auditor;
- POSH only for the committee;
- cost per hire only for cost roles;
- exports that respect the viewer.

Re-review once stage 2 exists. Every export and scheduled delivery needs its own server check and view/export logging (S-2).

## 4. Findings: cells without a server check

| # | Severity | Finding | Where | Recommendation |
|---|---|---|---|---|
| S-1 | **High** | **A grievance about a person is visible to them and they can close it.** Spec 2.1 says "A grievance about HR or a manager is never routed to that person and is not visible to them." `getRecordsPage` lists every GENERAL/DISCIPLINE grievance of the company to CEO/Management/HR Head, with no `aboutEmployeeId ≠ viewer` filter. `closeGrievance` lets that same person close it. The HR Head is also the scorecard subject, and KPI 12 counts closure within 7 working days, so they can close grievances about themselves that count toward their own score. | `actions/hr-ops-records.actions.ts:getRecordsPage`, `:closeGrievance`, `:recordGrievance`; `lib/hr-ops/access.ts:canSeeGrievances` | Pass the grievance's `aboutEmployeeId` into the check. Refuse (and hide) when it is the viewer's own employee id, or when the viewer is in the line management of the person it is about. Route such a grievance to the next level up (management; CEO if management is the subject). Add a guard so `closedById` is never the user of `aboutEmployeeId`. Add an integration test. |
| S-2 | Medium | **No logging of views of confidential records.** Spec 2.1 says "Log every view and export of confidential records." ROADMAP Phase 1 promised view/export logging. Only writes are audited. Nothing is logged when someone opens grievances, payroll corrections, a scorecard, a new-employee review, a candidate's HR panel with offer pay, or an evidence/proof file. | `actions/hr-ops-records.actions.ts:getRecordsPage`; `actions/hr-ops-scorecard.actions.ts:getScorecard`; `actions/hr-ops-reviews.actions.ts:getHireReview`; `actions/hr-ops-recruitment.actions.ts:getCandidateHrPanel`; `actions/hr-ops-task.actions.ts:getHrTaskAttachment`; `actions/hr-ops-checklist.actions.ts:getChecklistAttachment` | Write `HrOpsAuditEvent` `action = 'VIEW'` (entity, viewer, no content) from these functions. Deduplicate per viewer, record and day. Phase 6 exports must log `EXPORT`. **Fixed (D129):** one helper, `logConfidentialView`, logs `VIEWED` with ids only from all six functions and `getFilingProof`. |
| S-3 | Medium | **The person scored records, and in one case decides, facts about themselves.** No action compares the record's employee with the viewer: an HR Head can decide their own probation (`decideProbation`), set their own probation end and exit type, and record exit types, payroll corrections and grievance closures. Exit types, payroll corrections and grievance closures feed their own KPIs 11, 7b and 12 (D95). The audit trail records it, but nothing flags or stops it. | `actions/hr-ops-records.actions.ts:decideProbation`, `:setProbationEnd`, `:setExitType`, `:recordPayrollCorrection`, `:closeGrievance` | Refuse decisions about one's own record (`employeeId === viewer.employeeId`). Consider a "recorded by the person scored" marker on KPI facts, or an integrity detector for it. The owner decides how strict to be. |
| S-4 | Low | **Statutory filing proof is accepted without a type check and can never be opened.** `markFilingFiled` stores whatever the browser declares (`proofMime`, up to 3 MB) without the byte check that task evidence uses (`lib/hr-ops/evidence.ts`, D30). No server function returns the proof, so management and auditors can't inspect the "with proof" behind KPI 6 (spec 0.1 test 3). A viewer added later without the check would reopen the stored-XSS route closed in D30. | `actions/hr-ops-records.actions.ts:markFilingFiled` | Validate with `checkEvidence`. Add a gated getter (`canRecordHrFacts` or Auditor) that serves the stored type and logs the view. **Fixed (D132):** `checkEvidence` on upload; `getFilingProof` (gated, logged) and "Open proof" on the records page. |
| S-5 | Low (recorded) | **Recruitment honours CRM permissions as well as grants.** `canWorkFor` and `canReadFor` accept CRM `recruit:write`/`recruit:read`, and `canPayroll`/offer pay accept CRM `hr:payroll`. Holders of those CRM roles work or read candidates of every company, outside grant scoping. This is a recorded exception (D75; the ATS is single-company) to D6. | `actions/hr-ops-recruitment.actions.ts:canWorkFor`, `:canReadFor`, `:getBench`; `actions/hr-ops-records.actions.ts:canPayroll` | Owner to confirm (ROADMAP question 30 covers pay only). List which CRM roles hold `recruit:*` and `hr:payroll` before go-live. |
| S-6 | Low (ops) | **The tick does not install new guards first.** The `tasks`, `checklists` and `eod` steps don't call `ensureHrOpsGuards`. After a deploy that raises `GUARDS_VERSION`, those steps write unguarded until an HR-ops action, or the recruitment/hire-review/integrity/scorecard step, installs them. | `lib/hr-ops/server/tick.ts:runHrOpsTick` | Call `await ensureHrOpsGuards(prisma)` at the top of `runHrOpsTick`. Until then, follow RUNBOOK §7 step 3. **Fixed (D133):** `runHrOpsTick` calls `ensureHrOpsGuards` before any step. |
| S-7 | Medium (denies a legitimate role) | **Department heads can't raise or read requisitions.** A Department Head grant must name its department (D71, question 26). `canRaiseRequisition` and `requisitionAccess` check the company scope only, and `grantCovers` rejects a department-scoped grant for a scope without a department. So the spec's "manpower requirement raised" by a department head (D49) is refused. A company-wide Department Head grant would allow raising, but makes nobody head of any department for approvals. | `lib/hr-ops/access.ts:canRaiseRequisition`, `:requisitionAccess`, `:canReadCandidates` (D75 intends the last) | Pass the opening's department into the scope, or let a department-scoped Department Head grant raise and read requisitions of that department. Add a test. **Fixed (D134):** the opening's department is part of the scope for raising, listing and reading; tested in `review-fixes.test.ts`. |

**Notes (not access defects):**
- **Menu.** Every menu entry needs CRM `hr:read` (`config/navigation.ts`). Reporting managers, interviewers, new employees and POSH committee members without it reach `/hr-ops/reviews`, `/hr-ops/recruitment/my-part` and `/hr-ops/records` only from a notification link. My Work shows HR tasks, today's checklist, the end-of-day report and the hiring count; it does not show reviews due, feedback asked or flags to explain.
- **AC 14 coverage in CI.**
  - Tasks are tested for every role (`actions/hr-ops-task.integration.test.ts`).
  - Checklists, end-of-day, recruitment and scorecard access have unit tests (`lib/hr-ops/access.test.ts`) and partial integration tests (Phases 4–5 awaiting CI).
  - There is no per-role integration test for HR records, grievances or POSH beyond `scorecard.integration.test.ts` "a recorded grievance … POSH is the committee's only".
  - Exports: Phase 6.

## 5. What was checked
- Every exported function in the ten `actions/hr-ops-*.actions.ts` files, against `lib/hr-ops/access.ts`.
- The page files under `app/(dashboard)/hr-ops/`: no direct database access.
- `middleware.ts`.
- The navigation config.
- The guard list in `lib/hr-ops/db-guards.ts`.

Not checked:
- the ATS's own actions beyond the HR-ops hooks;
- the CRM role-to-permission table;
- anything at runtime.
