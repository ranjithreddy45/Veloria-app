// ============================================================
// finance-ops database guards (docs/finance-ops/SPEC.md §2, DECISIONS F4).
//
// The three locks, enforced by Postgres so no page, link, API route or future
// action can get round them. Every guard does nothing while the `finance_ops`
// switch (HrOpsFlag row) is off, so installing them changes no behaviour.
//
// 1. Nobody pays alone (Payout):
//    - a payout is never inserted already APPROVED or PAID;
//    - it becomes APPROVED only by someone holding an active, unscoped CEO
//      grant (the MD) who did not create it, and never while held; the
//      approved amount is fixed at that moment;
//    - a change to amount, vendor or bank account on an approved payout
//      cancels the approval (back to PENDING, reason recorded);
//    - it becomes PAID only from APPROVED, unheld, at the approved amount;
//    - a PAID payout's amount, vendor and bank account never change;
//    - a bank-change hold is not lifted while the vendor has an unapproved
//      bank account.
// 2. Changed bank details (FinVendorBankAccount): a new account holds every
//    unpaid payout to that vendor; account details are never edited (a change
//    is a new row); an account becomes ACTIVE only with a recorded call and the
//    MD's approval.
// 3. Receipts (Payment): a receipt that is not PENDING/FAILED is never deleted;
//    a COMPLETED receipt's amount, method, invoice, receipt number, transaction
//    id and dates never change, and it may only move to CANCELLED or REFUNDED
//    with a reason; a receipt entered by hand is never dated before today (IST).
//
// `prisma db push` cannot create triggers, so this runs idempotently from
// prisma/bootstrap.ts and once per process before finance-ops work, and always
// before the switch is turned on. Undo: docs/finance-ops/migrations/step-2.down.sql.
// ============================================================

import type { PrismaClient } from "@prisma/client";

export const FIN_GUARD_PREFIX = "FINOPS_GUARD";
/** Bump when FIN_OPS_GUARD_SQL changes, so running processes reinstall once. */
export const FIN_GUARDS_VERSION = 3; // 2: review fixes + cash previous working day; 3: vendor advances outside a run
const VERSION_KEY = "finops.guardsVersion";
const LOCK_KEY = 726_200_001; // pg advisory lock id for installing these guards

type Db = Pick<PrismaClient, "$transaction" | "$executeRawUnsafe" | "hrOpsSetting">;

const MD_GRANT = (col: string) => `EXISTS (
  SELECT 1 FROM "HrOpsRoleGrant" g
  WHERE g."userId" = ${col} AND g.role = 'CEO' AND g."revokedAt" IS NULL
    AND g."legalEntityId" IS NULL AND g."departmentId" IS NULL AND g.location IS NULL)`;

export const FIN_OPS_GUARD_SQL: string[] = [
  `CREATE OR REPLACE FUNCTION fin_ops_on() RETURNS boolean LANGUAGE sql STABLE AS $$
     SELECT coalesce((SELECT enabled FROM "HrOpsFlag" WHERE key = 'finance_ops'), false)
   $$`,

  // ---- Lock 1: payouts ----
  `CREATE OR REPLACE FUNCTION fin_payout_guard() RETURNS trigger LANGUAGE plpgsql AS $$
   DECLARE
     becoming_approved boolean;
     entering_run boolean;
   BEGIN
     IF NOT fin_ops_on() THEN RETURN NEW; END IF;

     IF TG_OP = 'INSERT' THEN
       IF NEW.status IN ('APPROVED', 'PAID') THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A payment starts unapproved and goes through a payment run for the MD to approve.';
       END IF;
       IF NEW."approvedById" IS NOT NULL OR NEW."approvedAmount" IS NOT NULL OR NEW."approvedAt" IS NOT NULL OR NEW."runId" IS NOT NULL THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A new payment carries no approval and no run.';
       END IF;
       -- A vendor whose bank account is being changed: held from the start.
       IF NEW."vendorId" IS NOT NULL AND EXISTS (
           SELECT 1 FROM "FinVendorBankAccount" a WHERE a."vendorId" = NEW."vendorId" AND a.status = 'PENDING') THEN
         NEW."holdReason" := 'BANK_CHANGED';
         NEW."heldAt" := (now() AT TIME ZONE 'UTC');
       END IF;
       RETURN NEW;
     END IF;

     becoming_approved := NEW.status = 'APPROVED' AND OLD.status IS DISTINCT FROM 'APPROVED';
     entering_run := NEW."runId" IS NOT NULL AND NEW."runId" IS DISTINCT FROM OLD."runId";

     -- A paid payout is final.
     IF OLD.status = 'PAID' AND (NEW.amount IS DISTINCT FROM OLD.amount
         OR NEW."vendorId" IS DISTINCT FROM OLD."vendorId"
         OR NEW."bankAccountId" IS DISTINCT FROM OLD."bankAccountId"
         OR NEW.status IS DISTINCT FROM OLD.status) THEN
       RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A paid payment cannot be changed. Record a correction instead.';
     END IF;

     -- The approval fields are written only by the approval itself.
     IF NOT becoming_approved THEN
       IF NEW."approvedById" IS NOT NULL AND NEW."approvedById" IS DISTINCT FROM OLD."approvedById" THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: Only the MD''s approval sets the approver.';
       END IF;
       NEW."approvedAmount" := OLD."approvedAmount";
       NEW."approvedAt" := OLD."approvedAt";
     END IF;

     -- A change to an approved payout cancels the approval.
     IF OLD.status = 'APPROVED' AND NEW.status = 'APPROVED' AND (
         NEW.amount IS DISTINCT FROM OLD.amount
         OR NEW."vendorId" IS DISTINCT FROM OLD."vendorId"
         OR NEW."bankAccountId" IS DISTINCT FROM OLD."bankAccountId"
         OR NEW.type IS DISTINCT FROM OLD.type
         OR NEW."billId" IS DISTINCT FROM OLD."billId"
         OR NEW."isAdvance" IS DISTINCT FROM OLD."isAdvance") THEN
       NEW.status := 'PENDING';
       NEW."approvedById" := NULL;
       NEW."approvedAt" := NULL;
       NEW."approvedAmount" := NULL;
       NEW."approvalCancelledAt" := (now() AT TIME ZONE 'UTC');
       NEW."approvalCancelReason" := CASE
         WHEN NEW.amount IS DISTINCT FROM OLD.amount THEN 'Amount changed after approval'
         WHEN NEW."bankAccountId" IS DISTINCT FROM OLD."bankAccountId" THEN 'Bank account changed after approval'
         WHEN NEW."vendorId" IS DISTINCT FROM OLD."vendorId" THEN 'Vendor changed after approval'
         ELSE 'Payment details changed after approval' END;
       RETURN NEW;
     END IF;

     -- Leaving approval any other way (cancelled, sent back): the approval goes with it.
     IF OLD.status = 'APPROVED' AND NEW.status NOT IN ('APPROVED', 'PAID') THEN
       NEW."approvedById" := NULL;
       NEW."approvedAt" := NULL;
       NEW."approvedAmount" := NULL;
     END IF;

     IF entering_run OR becoming_approved THEN
       -- A payment to a vendor is a vendor payment, with all its proof.
       IF NEW."vendorId" IS NOT NULL AND NEW.type <> 'VENDOR_PAYMENT' THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A payment to a vendor must be a vendor payment, with its order, bill and confirmed work.';
       END IF;
       -- Lock 2 (no proof, no payment): an approved bill for the same vendor
       -- that covers it (after netted advances), and Event Operations'
       -- confirmation by someone other than the preparer and the bill's author.
       -- (The order match is checked by the app.)
       IF NEW.type = 'VENDOR_PAYMENT' THEN
         IF NEW."isAdvance" THEN
           -- A vendor advance has no bill or work to prove: it goes only
           -- outside a run, with a written reason, for the MD to approve.
           IF NEW."billId" IS NOT NULL THEN
             RAISE EXCEPTION '${FIN_GUARD_PREFIX}: An advance cannot be linked to a bill.';
           END IF;
           IF NOT EXISTS (
               SELECT 1 FROM "FinPaymentRun" r WHERE r.id = NEW."runId" AND r.kind = 'OUTSIDE_RUN'
                 AND length(trim(coalesce(r.reason, ''))) >= 10) THEN
             RAISE EXCEPTION '${FIN_GUARD_PREFIX}: An advance is paid outside a run, with a reason for the MD.';
           END IF;
         ELSIF NEW."billId" IS NULL OR NOT EXISTS (
             SELECT 1 FROM "VendorBill" b WHERE b.id = NEW."billId" AND b.status = 'APPROVED'
               AND b."vendorId" = NEW."vendorId"
               AND NEW.amount + coalesce((SELECT sum(o.amount) FROM "Payout" o WHERE o."billId" = b.id AND o.id <> NEW.id AND o.status IN ('APPROVED', 'PAID')), 0)
                   <= b.amount - coalesce(b."nettedAdvanceAmount", 0) + 0.5) THEN
           RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A vendor payment needs an approved bill from the same vendor that covers it.';
         END IF;
         IF NOT NEW."isAdvance" AND NOT EXISTS (
             SELECT 1 FROM "FinWorkConfirmation" w JOIN "VendorBill" b ON b.id = w."billId"
             WHERE w."billId" = NEW."billId"
               AND w."confirmedById" IS DISTINCT FROM NEW."createdById"
               AND w."confirmedById" IS DISTINCT FROM NEW."runAddedById"
               AND w."confirmedById" IS DISTINCT FROM b."createdById") THEN
           RAISE EXCEPTION '${FIN_GUARD_PREFIX}: Nobody else has confirmed the work, so this payment cannot go ahead.';
         END IF;
       END IF;
     END IF;

     -- Becoming approved: the MD only, never the maker or whoever put it in
     -- the run, only inside a run, never while held.
     IF becoming_approved THEN
       IF OLD.status <> 'PENDING' THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: Only a payment waiting for approval can be approved.';
       END IF;
       IF NEW."approvedById" IS NULL OR NOT ${MD_GRANT('NEW."approvedById"')} THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: Only the MD approves payments.';
       END IF;
       IF NEW."approvedById" = NEW."createdById" OR NEW."approvedById" = NEW."runAddedById"
          OR NEW."approvedById" = (SELECT r."preparedById" FROM "FinPaymentRun" r WHERE r.id = NEW."runId") THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: The person who prepared a payment cannot approve it.';
       END IF;
       IF NEW."runId" IS NULL THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A payment is approved only inside a payment run.';
       END IF;
       IF NEW."holdReason" IS NOT NULL THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: This payment is held by the system and cannot be approved.';
       END IF;
       NEW."approvedAt" := (now() AT TIME ZONE 'UTC');
       NEW."approvedAmount" := NEW.amount;
     END IF;

     -- Becoming paid: only from approved, unheld, at the amount the MD approved.
     IF NEW.status = 'PAID' AND OLD.status IS DISTINCT FROM 'PAID' THEN
       IF OLD.status <> 'APPROVED' THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: Only a payment the MD approved can be marked paid.';
       END IF;
       IF NEW."holdReason" IS NOT NULL THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: This payment is held by the system and cannot be paid.';
       END IF;
       IF OLD."approvedAmount" IS NULL OR NEW.amount <> OLD."approvedAmount" OR OLD."approvedById" IS NULL THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: The amount differs from what the MD approved.';
       END IF;
     END IF;

     -- A bank-change hold stays while the vendor has an account not yet approved.
     IF OLD."holdReason" = 'BANK_CHANGED' AND NEW."holdReason" IS NULL AND EXISTS (
         SELECT 1 FROM "FinVendorBankAccount" a WHERE a."vendorId" = NEW."vendorId" AND a.status = 'PENDING') THEN
       RAISE EXCEPTION '${FIN_GUARD_PREFIX}: The vendor''s new bank account is not approved yet.';
     END IF;
     RETURN NEW;
   END $$`,
  `DROP TRIGGER IF EXISTS fin_payout_guard ON "Payout"`,
  `CREATE TRIGGER fin_payout_guard BEFORE INSERT OR UPDATE ON "Payout" FOR EACH ROW EXECUTE FUNCTION fin_payout_guard()`,

  // ---- Changed bank details ----
  `CREATE OR REPLACE FUNCTION fin_bank_account_guard() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     IF NOT fin_ops_on() THEN
       IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
       RETURN NEW;
     END IF;
     IF TG_OP = 'DELETE' THEN
       RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A bank account record is never deleted. Retire it instead.';
     END IF;
     IF TG_OP = 'INSERT' THEN
       IF NEW.status <> 'PENDING' THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A new bank account starts unapproved.';
       END IF;
       -- The number to call is the one on file when the change was asked for.
       NEW."phoneOnFile" := (SELECT v.phone FROM "Vendor" v WHERE v.id = NEW."vendorId");
       UPDATE "Payout" SET "holdReason" = 'BANK_CHANGED', "heldAt" = (now() AT TIME ZONE 'UTC')
        WHERE "vendorId" = NEW."vendorId" AND status IN ('PENDING', 'APPROVED');
       RETURN NEW;
     END IF;
     IF NEW."holderName" IS DISTINCT FROM OLD."holderName" OR NEW."accountNo" IS DISTINCT FROM OLD."accountNo"
        OR NEW.ifsc IS DISTINCT FROM OLD.ifsc OR NEW."upiId" IS DISTINCT FROM OLD."upiId"
        OR NEW."vendorId" IS DISTINCT FROM OLD."vendorId" OR NEW."phoneOnFile" IS DISTINCT FROM OLD."phoneOnFile" THEN
       RAISE EXCEPTION '${FIN_GUARD_PREFIX}: Bank details are never edited. Add the new account instead.';
     END IF;
     IF NEW.status = 'ACTIVE' AND OLD.status IS DISTINCT FROM 'ACTIVE' THEN
       IF NEW."calledAt" IS NULL OR NEW."calledById" IS NULL OR NEW."calledPhone" IS NULL
          OR NEW."phoneOnFile" IS NULL OR NEW."calledPhone" IS DISTINCT FROM NEW."phoneOnFile" THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: Record the call to the vendor on the number already on file first.';
       END IF;
       IF NEW."approvedById" = NEW."createdById" THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: Whoever added a bank account cannot approve it.';
       END IF;
       IF NEW."approvedById" IS NULL OR NOT ${MD_GRANT('NEW."approvedById"')} THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: Only the MD approves a new bank account.';
       END IF;
       NEW."approvedAt" := (now() AT TIME ZONE 'UTC');
     END IF;
     IF OLD.status = 'RETIRED' AND NEW.status <> 'RETIRED' THEN
       RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A retired bank account stays retired. Add it again instead.';
     END IF;
     RETURN NEW;
   END $$`,
  `DROP TRIGGER IF EXISTS fin_bank_account_guard ON "FinVendorBankAccount"`,
  `CREATE TRIGGER fin_bank_account_guard BEFORE INSERT OR UPDATE OR DELETE ON "FinVendorBankAccount" FOR EACH ROW EXECUTE FUNCTION fin_bank_account_guard()`,

  // ---- Work confirmations are never changed or removed ----
  `CREATE OR REPLACE FUNCTION fin_work_confirmation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     IF NOT fin_ops_on() THEN
       IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
       RETURN NEW;
     END IF;
     IF TG_OP = 'INSERT' THEN
       IF NOT EXISTS (SELECT 1 FROM "HrOpsRoleGrant" g WHERE g."userId" = NEW."confirmedById" AND g.role = 'EVENT_OPERATIONS' AND g."revokedAt" IS NULL) THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: Only someone with the Event Operations role confirms a vendor''s work.';
       END IF;
       NEW."confirmedAt" := (now() AT TIME ZONE 'UTC');
       RETURN NEW;
     END IF;
     RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A work confirmation is never changed or removed.';
   END $$`,
  `DROP TRIGGER IF EXISTS fin_work_confirmation_guard ON "FinWorkConfirmation"`,
  `CREATE TRIGGER fin_work_confirmation_guard BEFORE INSERT OR UPDATE OR DELETE ON "FinWorkConfirmation" FOR EACH ROW EXECUTE FUNCTION fin_work_confirmation_guard()`,

  // ---- Lock 3: receipts ----
  `CREATE OR REPLACE FUNCTION fin_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     IF NOT fin_ops_on() THEN
       IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
       RETURN NEW;
     END IF;
     IF TG_OP = 'DELETE' THEN
       IF OLD.status IN ('PENDING', 'FAILED') THEN RETURN OLD; END IF;
       RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A receipt is never deleted. Cancel it with a reason; the original stays.';
     END IF;
     IF TG_OP = 'INSERT' THEN
       -- Entered by hand (not the payment gateway): never dated before today, India time.
       -- Cash counted after closing may take the previous working day (Sunday off).
       IF NEW.method <> 'RAZORPAY' AND NEW."paidAt" IS NOT NULL
          AND NEW."paidAt" < (((
                (now() AT TIME ZONE 'Asia/Kolkata')::date
                - CASE WHEN NEW.method <> 'CASH' THEN 0
                       WHEN extract(dow FROM (now() AT TIME ZONE 'Asia/Kolkata')::date - 1) = 0 THEN 2
                       ELSE 1 END
              )::timestamp AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'UTC') THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A receipt cannot be back-dated.';
       END IF;
       RETURN NEW;
     END IF;
     IF OLD.status = 'COMPLETED' THEN
       IF NEW.amount IS DISTINCT FROM OLD.amount OR NEW.method IS DISTINCT FROM OLD.method
          OR NEW."invoiceId" IS DISTINCT FROM OLD."invoiceId" OR NEW."receiptNumber" IS DISTINCT FROM OLD."receiptNumber"
          OR NEW."transactionId" IS DISTINCT FROM OLD."transactionId" OR NEW."paidAt" IS DISTINCT FROM OLD."paidAt"
          OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
         RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A receipt cannot be edited. Cancel it with a reason and record a new one.';
       END IF;
       IF NEW.status <> 'COMPLETED' THEN
         IF NEW.status NOT IN ('CANCELLED', 'REFUNDED') THEN
           RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A completed receipt can only be cancelled or refunded.';
         END IF;
         IF coalesce(btrim(NEW."cancelReason"), '') = '' AND coalesce(btrim(NEW."refundReason"), '') = '' THEN
           RAISE EXCEPTION '${FIN_GUARD_PREFIX}: Give a reason to cancel or refund a receipt.';
         END IF;
       END IF;
     END IF;
     IF OLD.status IN ('CANCELLED', 'REFUNDED') AND NEW.status IS DISTINCT FROM OLD.status THEN
       RAISE EXCEPTION '${FIN_GUARD_PREFIX}: A cancelled or refunded receipt cannot be reopened. Record a new one.';
     END IF;
     RETURN NEW;
   END $$`,
  `DROP TRIGGER IF EXISTS fin_receipt_guard ON "Payment"`,
  `CREATE TRIGGER fin_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON "Payment" FOR EACH ROW EXECUTE FUNCTION fin_receipt_guard()`,
];

/** Install (or refresh) every guard. Idempotent; serialised across processes by an advisory lock. */
export async function installFinanceOpsGuards(db: Db): Promise<void> {
  await db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${LOCK_KEY})`);
      for (const sql of FIN_OPS_GUARD_SQL) await tx.$executeRawUnsafe(sql);
      await tx.hrOpsSetting.upsert({
        where: { key: VERSION_KEY },
        create: { key: VERSION_KEY, value: FIN_GUARDS_VERSION },
        update: { value: FIN_GUARDS_VERSION },
      });
    },
    { timeout: 30_000, maxWait: 30_000 },
  );
}

let ensured: Promise<void> | null = null;

/** Once per process before finance-ops work: install unless this version is already in. */
export function ensureFinanceOpsGuards(db: Db & Pick<PrismaClient, "hrOpsSetting">): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      const row = await db.hrOpsSetting.findUnique({ where: { key: VERSION_KEY }, select: { value: true } }).catch(() => null);
      if (row?.value === FIN_GUARDS_VERSION) return;
      await installFinanceOpsGuards(db);
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

export function isFinGuardError(e: unknown): boolean {
  return e instanceof Error && e.message.includes(FIN_GUARD_PREFIX);
}

/** The guard's own sentence, without the prefix and Prisma's wrapper. */
export function finGuardMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  const hit = new RegExp(`${FIN_GUARD_PREFIX}:\\s*([^"\\\\\\n]+)`).exec(m);
  return hit ? hit[1].trim().replace(/''/g, "'") : "That change is not allowed.";
}
