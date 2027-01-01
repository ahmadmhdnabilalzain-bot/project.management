import { and, desc, eq, inArray, lt, ne, sql } from 'drizzle-orm';
import { progressWeight, progressWeightSet } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export type WeightSetRow = typeof progressWeightSet.$inferSelect;
export type NewWeightSet = typeof progressWeightSet.$inferInsert;

export interface WeightRow {
  readonly wbsNodeId: string;
  readonly parentNodeId: string | null;
  readonly weightBp: number;
}

interface SetKey {
  readonly tenantId: string;
  readonly projectId: string;
  readonly weightSetId: string;
}

const CHUNK = 1000;

/** Storage of the weight sets. Every method runs inside the caller's `withScope` transaction. */
export class WeightSetRepository {
  async find(tx: TenantTransaction, projectId: string, id: string): Promise<WeightSetRow | null> {
    const [row] = await tx
      .select()
      .from(progressWeightSet)
      .where(and(eq(progressWeightSet.projectId, projectId), eq(progressWeightSet.id, id)));
    return row ?? null;
  }

  async active(tx: TenantTransaction, projectId: string): Promise<WeightSetRow | null> {
    const [row] = await tx
      .select()
      .from(progressWeightSet)
      .where(
        and(eq(progressWeightSet.projectId, projectId), eq(progressWeightSet.status, 'active')),
      );
    return row ?? null;
  }

  /** Newest first, from below `beforeVersion`. */
  async page(
    tx: TenantTransaction,
    projectId: string,
    beforeVersion: number | undefined,
    limit: number,
    drafts: boolean,
  ): Promise<WeightSetRow[]> {
    return tx
      .select()
      .from(progressWeightSet)
      .where(
        and(
          eq(progressWeightSet.projectId, projectId),
          beforeVersion === undefined ? undefined : lt(progressWeightSet.versionNo, beforeVersion),
          drafts ? undefined : ne(progressWeightSet.status, 'draft'),
        ),
      )
      .orderBy(desc(progressWeightSet.versionNo))
      .limit(limit);
  }

  async nextVersion(tx: TenantTransaction, projectId: string): Promise<number> {
    const [row] = await tx
      .select({ last: sql<number>`coalesce(max(${progressWeightSet.versionNo}), 0)::int` })
      .from(progressWeightSet)
      .where(eq(progressWeightSet.projectId, projectId));
    return (row?.last ?? 0) + 1;
  }

  async insert(tx: TenantTransaction, set: NewWeightSet): Promise<WeightSetRow> {
    const [row] = await tx.insert(progressWeightSet).values(set).returning();
    if (row === undefined) throw new Error('The weight set insert returned no row.');
    return row;
  }

  /** The version moves with every change, so `If-Match` sees it. */
  async change(
    tx: TenantTransaction,
    set: WeightSetRow,
    values: Partial<Pick<NewWeightSet, 'status' | 'treeSha256' | 'activatedAt' | 'activatedBy'>>,
  ): Promise<WeightSetRow> {
    const [row] = await tx
      .update(progressWeightSet)
      .set({ ...values, rowVersion: set.rowVersion + 1 })
      .where(eq(progressWeightSet.id, set.id))
      .returning();
    if (row === undefined) throw new Error(`Weight set ${set.id} was not updated.`);
    return row;
  }

  /** An active set is superseded without any other change: the database allows no more. */
  async supersede(tx: TenantTransaction, id: string): Promise<void> {
    await tx
      .update(progressWeightSet)
      .set({ status: 'superseded' })
      .where(eq(progressWeightSet.id, id));
  }

  async weights(tx: TenantTransaction, weightSetId: string): Promise<WeightRow[]> {
    return tx
      .select({
        wbsNodeId: progressWeight.wbsNodeId,
        parentNodeId: progressWeight.parentNodeId,
        weightBp: progressWeight.weightBp,
      })
      .from(progressWeight)
      .where(eq(progressWeight.weightSetId, weightSetId));
  }

  async replaceWeights(
    tx: TenantTransaction,
    key: SetKey,
    rows: readonly WeightRow[],
  ): Promise<void> {
    await tx.delete(progressWeight).where(eq(progressWeight.weightSetId, key.weightSetId));
    for (let from = 0; from < rows.length; from += CHUNK) {
      await tx
        .insert(progressWeight)
        .values(rows.slice(from, from + CHUNK).map((row) => ({ ...key, ...row })));
    }
  }

  async removeWeights(
    tx: TenantTransaction,
    weightSetId: string,
    nodeIds: readonly string[],
  ): Promise<void> {
    if (nodeIds.length === 0) return;
    await tx
      .delete(progressWeight)
      .where(
        and(
          eq(progressWeight.weightSetId, weightSetId),
          inArray(progressWeight.wbsNodeId, [...nodeIds]),
        ),
      );
  }

  /** The effective weight of each leaf, fixed at activation and never recomputed on read. */
  async storeNano(
    tx: TenantTransaction,
    weightSetId: string,
    nanoByLeaf: ReadonlyMap<string, bigint>,
  ): Promise<void> {
    const entries = [...nanoByLeaf].map(([id, nano]) => ({ id, nano: nano.toString() }));
    for (let from = 0; from < entries.length; from += CHUNK) {
      await tx.execute(sql`
        update progress_weight w set nano = v.nano
        from jsonb_to_recordset(${JSON.stringify(entries.slice(from, from + CHUNK))}::jsonb)
          as v(id uuid, nano bigint)
        where w.weight_set_id = ${weightSetId} and w.wbs_node_id = v.id`);
    }
  }
}
