/** The project's gas test limits. Each call runs inside `withScope`. */
import type { HseLimitKey } from '@pm/contracts';
import { asc, eq } from 'drizzle-orm';
import { projectHseLimits } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface StoredLimit {
  readonly key: HseLimitKey;
  readonly value: number;
  readonly sourceNote: string;
}

export class HseLimitRepository {
  async list(tx: TenantTransaction, projectId: string): Promise<StoredLimit[]> {
    const rows = await tx
      .select()
      .from(projectHseLimits)
      .where(eq(projectHseLimits.projectId, projectId))
      .orderBy(asc(projectHseLimits.limitKey));
    return rows.map((row) => ({
      key: row.limitKey as HseLimitKey,
      value: row.value,
      sourceNote: row.sourceNote,
    }));
  }

  async put(tx: TenantTransaction, row: typeof projectHseLimits.$inferInsert): Promise<void> {
    await tx
      .insert(projectHseLimits)
      .values(row)
      .onConflictDoUpdate({
        target: [projectHseLimits.tenantId, projectHseLimits.projectId, projectHseLimits.limitKey],
        set: {
          value: row.value,
          sourceNote: row.sourceNote,
          setBy: row.setBy,
          setAt: row.setAt,
        },
      });
  }
}
