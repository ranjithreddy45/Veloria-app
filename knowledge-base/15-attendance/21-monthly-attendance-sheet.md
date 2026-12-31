# 21 Monthly Attendance Sheet Architecture

## Monthly Sheet Generation (`generateAttendanceSheet`)

Calculates monthly totals per active employee:
- `workingDays`: days in the month, less holidays and one week off per week (as many as the month has Sundays). Saturdays and Sundays are working days: everyone takes one day off a week, on any day (`src/lib/hr/work-week.ts`, owner 22 Dec 2026). December 2026 = 31 − 1 holiday − 4 = 26.
- Sales and Operations: at most 2 people on a week off on the same day (checked when a week off is asked for, approved, or marked by HR). A week off can be booked up to 31 days ahead.
- `presentDays`: Sum of present and half-days.
- `leaveDays`: Approved paid leave days.
- `lopDays`: `Math.max(0, workingDays - presentDays - leaveDays)`.
