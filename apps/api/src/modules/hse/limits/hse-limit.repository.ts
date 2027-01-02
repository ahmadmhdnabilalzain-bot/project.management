/** The project's gas test limits. Each call runs inside `withScope`. */
import type { HseLimitKey } from '@pm/contracts';
import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import { participants, projectHseLimits } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface StoredLimit {
  readonly key: HseLimitKey;
  readonly value: number;
  readonly sourceNote: string;
  readonly own: boolean;
}

export class HseLimitRepository {
  /** The project’s limits, and the ones `organisationId` set for its own permits. */
  async list(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<StoredLimit[]> {
    const rows = await tx
      .select()
      .from(projectHseLimits)
      .where(
        and(
          eq(projectHseLimits.projectId, projectId),
          or(isNull(projectHseLimits.ownerOrgId), eq(projectHseLimits.ownerOrgId, organisationId)),
        ),
      )
      .orderBy(asc(projectHseLimits.limitKey), asc(projectHseLimits.ownerOrgId));
    return rows.map((row) => ({
      key: row.limitKey as HseLimitKey,
      value: row.value,
      sourceNote: row.sourceNote,
      own: row.ownerOrgId !== null,
    }));
  }

  /** Whether the company hosts this project: its safety role sets the project’s limits. */
  async hosts(tx: TenantTransaction, projectId: string, organisationId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, organisationId),
          eq(participants.isHost, true),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.length > 0;
  }

  /**
   * One writer of a project's limits at a time: each is judged against the others as they are
   * committed.
   */
  async lock(tx: TenantTransaction, projectId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`hse.limits:${projectId}`}, 0))`,
    );
  }

  async put(tx: TenantTransaction, row: typeof projectHseLimits.$inferInsert): Promise<void> {
    await tx
      .insert(projectHseLimits)
      .values(row)
      .onConflictDoUpdate({
        target: [
          projectHseLimits.tenantId,
          projectHseLimits.projectId,
          projectHseLimits.limitKey,
          projectHseLimits.ownerOrgId,
        ],
        set: {
          value: row.value,
          sourceNote: row.sourceNote,
          setBy: row.setBy,
          setAt: row.setAt,
        },
      });
  }
}
