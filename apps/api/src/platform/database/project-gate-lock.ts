/**
 * One advisory lock per project for what a taking over is judged on (handover design section 5.5).
 * A certification takes it exclusively before reading; every writer of one of those populations
 * takes it shared before its own row lock, so the two cannot interleave and writers do not block
 * each other. Released at commit. It works across modules, unlike an isolation level.
 */
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from './tenant-transaction.js';

export interface ProjectGate {
  readonly tenantId: string;
  readonly projectId: string;
  readonly mode: 'shared' | 'exclusive';
}

export async function lockProjectGate(
  tx: TenantTransaction,
  { tenantId, projectId, mode }: ProjectGate,
): Promise<void> {
  const lock =
    mode === 'exclusive'
      ? sql.raw('pg_advisory_xact_lock')
      : sql.raw('pg_advisory_xact_lock_shared');
  await tx.execute(
    sql`select ${lock}(hashtext(${`handover.gate:${tenantId}`}), hashtext(${projectId}))`,
  );
}
