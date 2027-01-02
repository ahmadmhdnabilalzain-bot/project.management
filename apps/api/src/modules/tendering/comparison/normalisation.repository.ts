import { asc, eq } from 'drizzle-orm';
import { bidNormalisations } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type NewNormalisation = typeof bidNormalisations.$inferInsert;

/** Row security gives these to the price side of the tender only, and takes none back. */
export class NormalisationRepository {
  /** In the order entered. */
  list(tx: TenantTransaction, tenderId: string) {
    return tx
      .select()
      .from(bidNormalisations)
      .where(eq(bidNormalisations.tenderId, tenderId))
      .orderBy(asc(bidNormalisations.createdAt), asc(bidNormalisations.id));
  }

  async insert(tx: TenantTransaction, row: NewNormalisation): Promise<void> {
    await tx.insert(bidNormalisations).values(row);
  }
}
