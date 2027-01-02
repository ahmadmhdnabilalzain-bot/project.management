import { and, desc, eq, sql } from 'drizzle-orm';
import { externalInspectionRecords } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';

export type ExternalRecordRow = typeof externalInspectionRecords.$inferSelect;

const table = externalInspectionRecords;

export class ExternalRecordRepository {
  async find(
    tx: TenantTransaction,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<ExternalRecordRow | null> {
    const query = tx.select().from(table).where(eq(table.id, id));
    const [row] = await (options.lock === true ? query.for('update') : query);
    return row ?? null;
  }

  list(
    tx: TenantTransaction,
    projectId: string,
    filter: {
      readonly recordKind?: string | undefined;
      readonly inspectionRequestId?: string | undefined;
      readonly after?: InstantPosition | undefined;
    },
    limit: number,
  ) {
    const { recordKind, inspectionRequestId, after } = filter;
    return tx
      .select({ row: table, at: exactInstant(table.createdAt) })
      .from(table)
      .where(
        and(
          eq(table.projectId, projectId),
          recordKind === undefined ? undefined : eq(table.recordKind, recordKind),
          inspectionRequestId === undefined ? undefined : eq(table.requestId, inspectionRequestId),
          after === undefined
            ? undefined
            : sql`(${table.createdAt}, ${table.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(table.createdAt), desc(table.id))
      .limit(limit);
  }

  async insert(tx: TenantTransaction, row: typeof table.$inferInsert): Promise<void> {
    await tx.insert(table).values(row);
  }

  async update(
    tx: TenantTransaction,
    id: string,
    changes: Partial<typeof table.$inferInsert>,
  ): Promise<void> {
    await tx.update(table).set(changes).where(eq(table.id, id));
  }
}
