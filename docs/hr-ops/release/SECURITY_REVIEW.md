# HR-ops security review: access by role

Phase 7 deliverable (spec 2.1, AC 14). Written 21 Dec 2026 against `hr-ops/phase-5-scoring` @ 9e9549a1 plus its working tree. This is a code-reading review. Nothing was run against a database. Phase 6 (dashboards, reports, exports) was reviewed the same way on `hr-ops/phase-6-dashboards` (working tree, 21 Dec 2026); its column and §3 "Dashboards and reports" are filled in from that code, and updated on 22 Dec 2026 for the review fixes (D173–D188).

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
- **No other way in.** The only HR-ops API routes are the two CSV downloads of Phase 6 (`app/api/hr-ops/reports/[key]/csv`, `app/api/hr-ops/metrics/csv`); each calls the same action as the page, so it has the same checks. Notification links (including scheduled reports) point at the same pages, so a link grants nothing.
- **Database guards** (`db-guards.ts`) back the "never by the person concerned", "decided once" and "no backdating" rules underneath the actions.

## 2. Matrix

R = read, W = act or record, A = approve or decide. "co" = the companies the grant covers. "team" = people who report to them. "own" = their own records. — = no access.

| Role | Tasks | Follow-up (explanations, approval centre, rules) | Checklists | End-of-day | Recruitment | Scorecard | Integrity | Hire reviews | HR records | Dashboards / reports |
|---|---|---|---|---|---|---|---|---|---|---|
| **CEO** | R co · W assign, reassign, cancel, comment · A extensions, reopen completed | R approval centre · W rules, calendars, message log (unscoped grant) · A extensions | R co · W templates, items, settings (unscoped); recurring tasks · A verify (not own) | R co · W append correction | R co · W raise, hold/resume/cancel, owner, evaluator, conflict review · A requisitions, skip, budget, above-band, offer letter | R co incl. shadow rating · W snapshot, settings (unscoped) · A disputes | R co · W scan now (unscoped) · A review flags | R co, quality analysis, feedback comments · W submit when no manager | R/W filings, notices, payroll corrections, grievances, exit type (+ one correction), probation · A probation | R co: HR, recruitment and individual dashboards, every drill-down, attention panel with actions (linking to the page that holds the action; no in-place escalate, D184), all 11 reports, CSV, cost per hire · W recruitment costs (and reversals), saved views · A schedules, thresholds, save a run (unscoped grant, `canAdministerHrOps`) |
| **Management** | same as CEO | same as CEO | same as CEO | same as CEO | same as CEO | same as CEO | same as CEO | same as CEO | same as CEO | same as CEO |
| **HR Head** | R co · W assign co; own tasks · A — | W own explanations, extension requests · A — | R co · W own items (seeded owner role), recurring tasks co · A — | W own report · R co | R co · W raise, work candidates, steps, owner change, bench roles · A offer letter | R/W own (disputes, explanations) · A — | R/W own flags (explain once) | R co, quality analysis, feedback comments · W only as reporting manager | R/W filings, notices, payroll corrections, grievances, exit type, probation end · A probation | R co: HR and recruitment dashboards, drill-downs, cost per hire, individual views; 8 reports (not monthly HR management, task delay, repeated exceptions); grievance items not about them · W recruitment costs · no attention panel, no other people's scorecards (Q41) |
| **HR Executive** | R/W own (as assignee) | W own explanations, extension requests | R/W own items, if a checklist names this role | W own report (default writer) | R co · W raise, work candidates, own requisitions, bench entries | — (not scored, Q33) | R/W own flags | — unless reporting manager | R/W filings, notices, exit type (first entry), probation end; payroll corrections only with CRM `hr:payroll` · no grievances | R co: recruitment dashboard and its drill-downs; weekly recruitment report; own view · no HR dashboard unless a reporting manager (`/hr-ops` opens their tasks, D188), no costs |
| **Department Head** (grant with its department) | team only (as reporting manager) | — | — | — | R/W raise and read their own department's requisitions (S-7 fixed) · A department-head offer approvals for their department, on My part in hiring | — | R/W own flags | as reporting manager | — | R own department: recruitment dashboard counts (candidate lists refused, D151; no names or ids sent, D180), department manpower report; team view as reporting manager |
| **Reporting manager** (org chart) | R team · W — | — | R team | R team | as interviewer: scorecards on My part | R team (incl. the HR Head's manager) | — | R team · W submit reviews they own · sees new employee's 3 ratings, not the comment | — | R team: HR dashboard figures for their team, individual view of each person in it; nothing company-wide |
| **Auditor** | R co, no changes | — | R co | R co | R co | R co incl. shadow rating | R co | R co, quality analysis | R filings, notices, exits, probation · no grievances, no payroll corrections | R co: all dashboards, attention panel read-only (no actions), all 11 reports, CSV, cost per hire, run history · no grievance items, no writes |
| **Verifier** | R co · W comment · A complete or send back (never own) | R approval centre (verifications) | R co · A verify (never own) | R co | R co | — | — | — | — | R co: HR and recruitment dashboards and drill-downs · no reports, no attention panel |
| **Ordinary employee** | R/W own tasks | W own delay explanation, own email preference | — | — | as interviewer, evaluator or approver: My part in hiring | — | R/W own flags | W own feedback at day 30 and 90 · never sees their own review | — | R own: My HR view (own figures, tasks, today's checklist, own scorecard; in the "My HR" menu, D188); nobody else's |
| **POSH committee** | — | — | — | — | — | — | — | — | R/W/close POSH complaints of co only | POSH past-limit items only, and only in the attention panel, which needs a CEO or Management grant as well (S-8) |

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
- **Grievances.** `recordGrievance` uses `canSeeGrievances`; POSH uses `canSeePosh`. Listing, `closeGrievance` and `confirmHrRecord` also need no conflict: not the person it is about, nor anyone in their reporting line, and the next level up (`grievance-access.ts`, S-1, D190). A new grievance is routed only to those who may handle it; if nobody may, the CRM admins are alerted.
- **Exit type.** `setExitType` uses `canRecordHrFacts`; a correction needs management.
- **Probation decision.** `decideProbation`: CEO/Management/HR Head.
- **Database.** `hr_grievance_guard`, `hr_statutory_filing_guard`, `hr_exit_detail_guard`, `hr_probation_guard`.

### Dashboards and reports: `actions/hr-ops-dashboard.actions.ts` (switch `dashboards`), `actions/hr-ops-reports.actions.ts` (switch `reports`)
- **Every number.** The loaders (`lib/hr-ops/server/dashboard-data.ts`) query only the viewer's companies (unscoped grant: all), or themselves and their team; the pure layer (`dashboards.ts:canSeeFact` per figure, `mayShowMetric`) then keeps only facts the figure's audience covers, by company, department and location. A figure the viewer may not see is not computed (dashboards) or is named in "left out" (reports), never shown.
- **HR dashboard.** `getHrDashboard`: `HR_READ_ROLES` (CEO, Management, HR Head, Verifier, Auditor) or a reporting manager (`canSeeHrDashboard`); anyone else opening `/hr-ops` lands on `/hr-ops/tasks` (D188). Scorecard rows (performance) only for CEO, Management, Auditor, never the viewer's own; views logged, and the grievance, conflict and scorecard refs of the attention items shown are logged by type (D181). A figure the viewer may count but not open is sent as counts only (D180).
- **Recruitment dashboard.** `getRecruitmentDashboard`: `RECRUIT_READ`. Candidate-level lists need a company-wide hiring grant (D151): a Department Head's drill-down returns "counts only", and the dashboard data sent to them carries placeholders, never candidate names or ids, in the figures and the by-source table (`recruitmentForViewer`, D180). Cost per hire only for `COST_ROLES` (CEO, Management, HR Head, Auditor); its cost ids and the by-source candidates are logged.
- **Attention panel.** `getAttentionPanel`: CEO, Management; Auditor read-only (`isReadOnlyViewer`, no actions rendered). Grievances: code only; never about the viewer (dropped in `loadGrievances` and again in the pure layer); POSH only for `POSH_COMMITTEE`. Conflicts never to the matched person; the viewer's own scorecard never shown. Actions link to the page that holds the existing action, which keeps its own checks (D163); a button with no such page is not shown, and there is no in-place escalate or grievance reassignment (D184). The refs shown for grievances, scorecards and conflicts are logged, one log row per record type (D181).
- **Individual view.** `getIndividualView`: self, a reporting manager of the person, or an HR read role for their company (`individualView(...).allowed`); someone else's scorecard view is logged.
- **Drill-down and its CSV.** Open while `dashboards` or `reports` is on (D182). `getMetricRecords` re-parses the link (`parseDrillQuery` with the shared `parseFilterDims`: known metric, valid period, ids and plain locations only), recomputes the figure for this viewer and returns exactly its ids, or `null` (counts only). Candidate, cost, performance and grievance lists are logged, grouped by record type (D181); the CSV writes an `EXPORTED` audit event.
- **Saved views.** Owner only: list, save (`cleanSavedQuery`, at most 50) and delete filter on `userId`.
- **Thresholds.** `getDashboardSettings`: while `dashboards` is off, management (`canAdministerHrOps`) only; when on, CEO, Management, HR Head, Auditor read. `saveDashboardSettings`: `canAdministerHrOps` (switch on or off, as D130), validated, audited (D183).
- **Reports.** `listReports`/`getReport`/`getReportCsv`: the key is one of the eleven (`z.enum(REPORT_KEYS)`; `constructor` or `__proto__` is refused, D187), then `canViewReport` (the report's audience), then the figure-level checks above while building. Views logged (`VIEWED`, report and period, plus the confidential records its tables list, by type, D181), CSV audited (`EXPORTED`). `saveReportRun` and `saveSchedule`: `canAdministerHrOps` (which also seeds the default schedules on first view); `getSchedules` and `listReportRuns` also allow Auditors to read. Recipients must be active users; recipient roles must be in the report's audience (`checkRecipientRoles`, D186).
- **Recruitment costs.** `listRecruitmentCosts`: `COST_ROLES` for their companies, logged. `recordRecruitmentCost` / `reverseRecruitmentCost`: CEO, Management, HR Head for the cost's company; a real calendar date from 1 Jan 2020, not in the future (D185); never a salary or offer field.
- **Scheduled delivery.** `lib/hr-ops/server/report-jobs.ts`: a run is built for a system viewer scoped to the schedule's company; the message is a title and a link only (`deliveryMessage`), and the link rebuilds the report for the reader with their own permissions (D154). An all-company schedule reaches the role's holders in any company; since only roles in the report's audience can be chosen, every recipient can open it (D175, D186). Email goes through the outbox: sandboxed outside production (D166).
- **Database.** `hr_report_schedule_guard` (never deleted), `hr_p6_append_only` on `HrReportRun`, `hr_recruitment_cost_guard` (append-only, one reversal of the opposite amount with the same company, date, requisition and kind, D187) plus unique `reversesId`; no TRUNCATE. Guards version 10 (v10: the S-1 grievance close check).

## 4. Findings: cells without a server check

| # | Severity | Finding | Where | Recommendation |
|---|---|---|---|---|
| S-1 | **High** | **A grievance about a person is visible to them and they can close it.** Spec 2.1 says "A grievance about HR or a manager is never routed to that person and is not visible to them." `getRecordsPage` lists every GENERAL/DISCIPLINE grievance of the company to CEO/Management/HR Head, with no `aboutEmployeeId ≠ viewer` filter. `closeGrievance` lets that same person close it. The HR Head is also the scorecard subject, and KPI 12 counts closure within 7 working days, so they can close grievances about themselves that count toward their own score. | `actions/hr-ops-records.actions.ts:getRecordsPage`, `:closeGrievance`, `:recordGrievance`; `lib/hr-ops/access.ts:canSeeGrievances` | Pass the grievance's `aboutEmployeeId` into the check. Refuse (and hide) when it is the viewer's own employee id, or when the viewer is in the line management of the person it is about. Route such a grievance to the next level up (management; CEO if management is the subject). Add a guard so `closedById` is never the user of `aboutEmployeeId`. Add an integration test. **Fixed (D124, D190):** D124 hid a grievance about the viewer. D190 adds the reporting line both ways (a CEO is the last level up). It routes to the next level up: about HR, to management; about management, to the CEO. Only those handlers are notified, and the CRM admins are alerted when nobody qualifies. Guard v10 refuses a close by the about-employee's user, anyone up their line (CEO excepted, except POSH) or anyone below them. Tested in `lib/hr-ops/grievance-access.test.ts` and `grievance-access.integration.test.ts`. Still open in files owned elsewhere: the attention panel hides only grievances about the viewer, and the HR Head's KPI 12 still counts grievances about their own reports. |
| S-2 | Medium | **No logging of views of confidential records.** Spec 2.1 says "Log every view and export of confidential records." ROADMAP Phase 1 promised view/export logging. Only writes are audited. Nothing is logged when someone opens grievances, payroll corrections, a scorecard, a new-employee review, a candidate's HR panel with offer pay, or an evidence/proof file. | `actions/hr-ops-records.actions.ts:getRecordsPage`; `actions/hr-ops-scorecard.actions.ts:getScorecard`; `actions/hr-ops-reviews.actions.ts:getHireReview`; `actions/hr-ops-recruitment.actions.ts:getCandidateHrPanel`; `actions/hr-ops-task.actions.ts:getHrTaskAttachment`; `actions/hr-ops-checklist.actions.ts:getChecklistAttachment` | Write `HrOpsAuditEvent` `action = 'VIEW'` (entity, viewer, no content) from these functions. Deduplicate per viewer, record and day. Phase 6 exports must log `EXPORT`. **Fixed (D129):** one helper, `logConfidentialView`, logs `VIEWED` with ids only from all six functions and `getFilingProof`. |
| S-3 | Medium | **The person scored records, and in one case decides, facts about themselves.** No action compares the record's employee with the viewer: an HR Head can decide their own probation (`decideProbation`), set their own probation end and exit type, and record exit types, payroll corrections and grievance closures. Exit types, payroll corrections and grievance closures feed their own KPIs 11, 7b and 12 (D95). The audit trail records it, but nothing flags or stops it. | `actions/hr-ops-records.actions.ts:decideProbation`, `:setProbationEnd`, `:setExitType`, `:recordPayrollCorrection`, `:closeGrievance` | Refuse decisions about one's own record (`employeeId === viewer.employeeId`). Consider a "recorded by the person scored" marker on KPI facts, or an integrity detector for it. The owner decides how strict to be. |
| S-4 | Low | **Statutory filing proof is accepted without a type check and can never be opened.** `markFilingFiled` stores whatever the browser declares (`proofMime`, up to 3 MB) without the byte check that task evidence uses (`lib/hr-ops/evidence.ts`, D30). No server function returns the proof, so management and auditors can't inspect the "with proof" behind KPI 6 (spec 0.1 test 3). A viewer added later without the check would reopen the stored-XSS route closed in D30. | `actions/hr-ops-records.actions.ts:markFilingFiled` | Validate with `checkEvidence`. Add a gated getter (`canRecordHrFacts` or Auditor) that serves the stored type and logs the view. **Fixed (D132):** `checkEvidence` on upload; `getFilingProof` (gated, logged) and "Open proof" on the records page. |
| S-5 | Low (recorded) | **Recruitment honours CRM permissions as well as grants.** `canWorkFor` and `canReadFor` accept CRM `recruit:write`/`recruit:read`, and `canPayroll`/offer pay accept CRM `hr:payroll`. Holders of those CRM roles work or read candidates of every company, outside grant scoping. This is a recorded exception (D75; the ATS is single-company) to D6. | `actions/hr-ops-recruitment.actions.ts:canWorkFor`, `:canReadFor`, `:getBench`; `actions/hr-ops-records.actions.ts:canPayroll` | Owner to confirm (ROADMAP question 30 covers pay only). List which CRM roles hold `recruit:*` and `hr:payroll` before go-live. |
| S-6 | Low (ops) | **The tick does not install new guards first.** The `tasks`, `checklists` and `eod` steps don't call `ensureHrOpsGuards`. After a deploy that raises `GUARDS_VERSION`, those steps write unguarded until an HR-ops action, or the recruitment/hire-review/integrity/scorecard step, installs them. | `lib/hr-ops/server/tick.ts:runHrOpsTick` | Call `await ensureHrOpsGuards(prisma)` at the top of `runHrOpsTick`. Until then, follow RUNBOOK §7 step 3. **Fixed (D133):** `runHrOpsTick` calls `ensureHrOpsGuards` before any step. |
| S-7 | Medium (denies a legitimate role) | **Department heads can't raise or read requisitions.** A Department Head grant must name its department (D71, question 26). `canRaiseRequisition` and `requisitionAccess` check the company scope only, and `grantCovers` rejects a department-scoped grant for a scope without a department. So the spec's "manpower requirement raised" by a department head (D49) is refused. A company-wide Department Head grant would allow raising, but makes nobody head of any department for approvals. | `lib/hr-ops/access.ts:canRaiseRequisition`, `:requisitionAccess`, `:canReadCandidates` (D75 intends the last) | Pass the opening's department into the scope, or let a department-scoped Department Head grant raise and read requisitions of that department. Add a test. **Fixed (D134):** the opening's department is part of the scope for raising, listing and reading; tested in `review-fixes.test.ts`. |
| S-8 | Low (denies a legitimate role) | **POSH committee members see POSH past-limit items only if they also hold CEO or Management.** The attention panel is for CEO and Management (D147), and POSH items are filtered to the committee (D150), so a committee member who is not management never sees the item there. They still see and close POSH complaints on the HR records page (Phase 5). | `lib/hr-ops/dashboards.ts:ATTENTION_ROLES`, `actions/hr-ops-dashboard.actions.ts:getAttentionPanel` | Owner to decide whether committee members get a POSH-only view of the panel. Until then, the records page is where they follow POSH deadlines. |

**Notes (not access defects):**
- **Menu.** Every HR accountability menu entry needs CRM `hr:read` (`config/navigation.ts`); "My HR view" (`/hr-ops/me`) is in the employee "My HR" menu, open to all (D188). Reporting managers, interviewers, new employees and POSH committee members without it reach `/hr-ops/reviews`, `/hr-ops/recruitment/my-part` and `/hr-ops/records` only from a notification link. My Work shows HR tasks, today's checklist, the end-of-day report and the hiring count; it does not show reviews due, feedback asked or flags to explain.
- **AC 14 coverage in CI.**
  - Tasks are tested for every role (`actions/hr-ops-task.integration.test.ts`).
  - Checklists, end-of-day, recruitment and scorecard access have unit tests (`lib/hr-ops/access.test.ts`) and partial integration tests (Phases 4–5 awaiting CI).
  - There is no per-role integration test for HR records, grievances or POSH beyond `scorecard.integration.test.ts` "a recorded grievance … POSH is the committee's only".
  - Exports and dashboards: `lib/hr-ops/dashboards.integration.test.ts` — grievance about the viewer hidden, POSH only to the committee, codes only, auditor read-only, department head gets a non-zero candidate count with no records and no candidate in the dashboard data, a person without a role refused the dashboard and someone else's view; crafted report keys refused; CSV export audited; candidate views logged by type.

## 5. What was checked
- Every exported function in the twelve `actions/hr-ops-*.actions.ts` files (Phase 6 added `hr-ops-dashboard` and `hr-ops-reports`), against `lib/hr-ops/access.ts` and `lib/hr-ops/dashboards.ts`.
- The two CSV routes under `app/api/hr-ops/`.
- The page files under `app/(dashboard)/hr-ops/`: no direct database access.
- `middleware.ts`.
- The navigation config.
- The guard list in `lib/hr-ops/db-guards.ts`.

Not checked:
- the ATS's own actions beyond the HR-ops hooks;
- the CRM role-to-permission table;
- anything at runtime.
