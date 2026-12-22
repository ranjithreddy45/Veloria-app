// Every fix-list check, in the order of FIX_CHECK_KEYS. Spec: docs/fix-list/SPEC.md

import "server-only";
import type { FixCheck } from "@/lib/fix-list/types";
import { invoicePaidNotCovered } from "./invoice-paid-not-covered.server";
import { leadPaidNotWon } from "./lead-paid-not-won.server";
import { leadWonNoPayment } from "./lead-won-no-payment.server";
import { overdueNoFollowup } from "./overdue-no-followup.server";
import { leadsOwnedByLeaver } from "./leads-owned-by-leaver.server";
import { attendanceAwayUnapproved } from "./attendance-away-unapproved.server";
import { attendanceFlagUnreviewed } from "./attendance-flag-unreviewed.server";

export const FIX_CHECKS: FixCheck[] = [
  invoicePaidNotCovered,
  leadPaidNotWon,
  leadWonNoPayment,
  overdueNoFollowup,
  leadsOwnedByLeaver,
  attendanceAwayUnapproved,
  attendanceFlagUnreviewed,
];
