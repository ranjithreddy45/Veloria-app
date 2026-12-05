import type { Prisma, PrismaClient } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Does this lead carry a Google click identifier (gclid / gbraid / wbraid)?
 * Only such a lead can be uploaded to Google Ads as an offline conversion, so
 * the answer decides READY vs SKIPPED_NO_CLICK_ID on the upload columns.
 */
export async function leadHasClickId(db: Db, leadId: string): Promise<boolean> {
  const a = await db.leadAttribution.findUnique({
    where: { leadId },
    select: { gclid: true, gbraid: true, wbraid: true },
  });
  return !!(a?.gclid || a?.gbraid || a?.wbraid);
}
