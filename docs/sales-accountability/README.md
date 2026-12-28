# Sales accountability

Behind the `sales_accountability` switch (HR-ops settings), off by default. Off: nothing changes.

"Leads sales" = the Head of Sales named in Leads → Rules and targets, or a Super Admin. The Sales Head *role* is not enough: salespeople hold it.

| What | Where |
| --- | --- |
| Rules, no database | `src/lib/sales-ops/rules.ts` |
| Who may | `src/lib/sales-ops/access.server.ts` |
| Missed follow-ups list, filled by the 5-minute lane | `src/lib/sales-ops/leader-items.server.ts` |
| Deleted leads: reason, review, hold on erasing | `src/lib/sales-ops/deletions.server.ts` |
| Value on quoted leads, payment or reason on Won | `src/lib/sales-ops/status-gate.server.ts` |
| Page | `/sales/accountability`, `/sales/accountability/deleted` |

## What changes when it is on

1. A follow-up nobody handled within 3 hours goes on the Head of Sales' list if it was due in the last 7 days or the event is within 60 days. The late alerts go to the Head of Sales instead of everyone with the Sales Head role. An action needs a note. If the customer is still not contacted after 2 days it comes back. A moved date, a closed or a deleted lead leaves the list but is never counted as done.
2. Targets, typed achieved amounts and lead rules: Head of Sales and Super Admins. The Head of Sales: Super Admins only.
3. Deleting a lead needs a reason. Bulk delete skips leads with a deal or a payment. Deleted leads, old ones included, are erased only 30 days after somebody else agreed to the deletion.
4. Proposal sent and Negotiation need an expected value (taken from the quotation when there is one). Won needs a payment or a reason; a reason holds until its date, or 7 days. Bulk Won is refused for leads with neither.
5. The 7 PM report gets one line for the Head of Sales.

Bookings made from a paid deal still turn the lead Won by themselves.

## Undo

Turn the switch off. The 30-day erasing then runs as before, so review the deleted leads first. `down.sql` drops the four tables; `up.sql` and `down.sql` were rehearsed on an empty copy of the schema.
