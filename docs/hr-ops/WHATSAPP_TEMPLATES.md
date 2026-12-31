# HR-ops WhatsApp templates (draft, for the owner to submit)

WhatsApp messages the business starts need pre-approved templates (spec 2.4). HR-ops sends **nothing on WhatsApp** until the owner picks a number for internal alerts, separate from the customer-facing one (open item 3). These are the drafts to submit to AiSensy/Meta when that happens. Each carries a title and a link only — never salary, grievance, candidate or performance detail.

Category for all: **UTILITY**. Language: English. `{{1}}` is always the person's first name; the button opens the CRM link.

| Template name | Used for | Body (draft) | Button |
|---|---|---|---|
| `hrops_task_assigned` | A task is assigned or reassigned to you | Hi {{1}}, a new HR task has been assigned to you: {{2}}. Please acknowledge it in the CRM. | Open task → `/hr-ops/tasks/{{3}}` |
| `hrops_task_reminder` | Not acknowledged / due in 24 h / due in 2 h | Hi {{1}}, reminder about HR task {{2}}: {{3}}. | Open task |
| `hrops_task_overdue` | Deadline crossed; explanation required | Hi {{1}}, HR task {{2}} is past its deadline. Please update it or explain the delay in the CRM. | Open task |
| `hrops_escalation` | Escalation to manager / management / CEO | Hi {{1}}, HR task {{2}} is {{3}} overdue and needs your attention. | Open task |
| `hrops_approval_waiting` | A verification or deadline request is waiting for you | Hi {{1}}, an HR approval is waiting for you: {{2}}. | Open approvals → `/hr-ops/approvals` |
| `hrops_daily_summary` | One daily overdue summary | Hi {{1}}, you have {{2}} overdue HR task(s) today. | Open tasks → `/hr-ops/tasks` |

Parameter order matters with AiSensy (named parameters are sent in insertion order — see the AiSensy notes in the repo before mapping them).
