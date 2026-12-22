// ============================================================
// finance-ops: when a vendor bill is due (F18, F19). VendorBill.dueDate is the
// only source; a bill without one is due 7 days after it was approved. Pure:
// used by the chasing (step 3), number 3 and the cash forecast (step 4).
// ============================================================

import { istDayKey, shiftDayKey } from "@/lib/hr-ops/calendar";

export const VENDOR_BILL_DUE_DAYS = 7;

/** The bill's due day (YYYY-MM-DD, IST), or null for a bill with no due date that is not approved yet. */
export function billDueDay(b: { dueDate: Date | null; approvedAt: Date | null }): string | null {
  if (b.dueDate) return b.dueDate.toISOString().slice(0, 10); // @db.Date: UTC midnight of the IST day
  if (b.approvedAt) return shiftDayKey(istDayKey(b.approvedAt), VENDOR_BILL_DUE_DAYS);
  return null;
}
