# Removing a wrong quotation

Finance and admins (`quotes:delete`) can take a quotation off, from its page or from the lead's list, with a reason.

- The row leaves `SalesQuotation`, so every total, list and check stops counting it. The whole record (history, edits, line costs) is kept in `RemovedQuotation`.
- Refused when money was received on its invoice, a slot is blocked, or a vendor bill was raised from it.
- An unpaid invoice is named in the dialog and cancelled in the same step, through the invoice's own cancel action.
- The version it had replaced becomes current again. Customer links to it stop working. Its number is never used again.
- **Quotations → Removed quotations** lists them, with Put back. A cancelled invoice and a stopped link stay as they are.

| What | Where |
| --- | --- |
| Reasons and wording | `src/lib/sales/quote-removal.ts` |
| Check, remove, put back | `src/lib/sales/quote-removal.server.ts` |
| Who may, and the invoice | `src/actions/quote-removal.actions.ts` |

`up.sql` adds one table and changes nothing else. `down.sql` drops it, and with it every removed quotation: put back what is needed first.
