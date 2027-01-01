import { buildTree, type WbsTree } from '@pm/progress';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { wbsNodes } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { ProgressCommandError } from './progress.errors.js';

export interface PlanNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly code: string;
  readonly name: string;
  readonly sortOrder: number;
}

export interface PlanTree {
  readonly tree: WbsTree;
  readonly nodes: ReadonlyMap<string, PlanNode>;
}

/**
 * One writer of a project's weights and baseline programme at a time, held to commit: version
 * numbers, the one active set and the checks before a lock all rest on it.
 */
export async function lockPlan(tx: TenantTransaction, projectId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`pm.progress.plan:${projectId}`}, 0))`,
  );
}

/** The live WBS of a project, or null while it has none. */
export async function findPlanTree(
  tx: TenantTransaction,
  projectId: string,
): Promise<PlanTree | null> {
  const rows: PlanNode[] = await tx
    .select({
      id: wbsNodes.id,
      parentId: wbsNodes.parentId,
      code: wbsNodes.code,
      name: wbsNodes.nameEn,
      sortOrder: wbsNodes.sortOrder,
    })
    .from(wbsNodes)
    .where(and(eq(wbsNodes.projectId, projectId), isNull(wbsNodes.deletedAt)));
  if (rows.length === 0) return null;
  return { tree: buildTree(rows), nodes: new Map(rows.map((row) => [row.id, row])) };
}

export async function requirePlanTree(tx: TenantTransaction, projectId: string): Promise<PlanTree> {
  const found = await findPlanTree(tx, projectId);
  if (found === null) {
    throw new ProgressCommandError('wbsEmpty', 'The project has no work breakdown.');
  }
  return found;
}
