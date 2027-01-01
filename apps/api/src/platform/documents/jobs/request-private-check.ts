import { randomUUID } from 'node:crypto';
import { privateDocumentCheckRequestedV1 } from '@pm/contracts';
import { and, eq, sql } from 'drizzle-orm';
import { currentTenantId } from '../../database/schema/current-tenant.js';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { Outbox } from '../../events/outbox.js';
import { prvDocumentCheckJobs } from './private-check.schema.js';

export interface PrivateCheckRequest {
  /** The company that holds the paper; the transaction is scoped to it. */
  readonly orgId: string;
  readonly recordType: string;
  readonly recordId: string;
}

const CHECKED = new Set(['person_document', 'company_document']);

/**
 * Asks for a paper to be compared with its files, in the transaction of the change that calls for
 * it, so that no such change goes without a check.
 */
export async function requestPrivateCheck(
  tx: TenantTransaction,
  outbox: Outbox,
  { orgId, recordType, recordId }: PrivateCheckRequest,
): Promise<void> {
  if (!CHECKED.has(recordType)) return;
  const type = recordType as 'person_document' | 'company_document';
  // Held to the end of the transaction, so that two changes do not take the same number.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`pm.document-check:${recordId}`}, 0))`,
  );
  const [last] = await tx
    .select({ checkNo: sql<number>`coalesce(max(${prvDocumentCheckJobs.checkNo}), 0)::int` })
    .from(prvDocumentCheckJobs)
    .where(
      and(eq(prvDocumentCheckJobs.recordId, recordId), eq(prvDocumentCheckJobs.recordType, type)),
    );
  const checkNo = (last?.checkNo ?? 0) + 1;
  const jobId = randomUUID();
  await tx.insert(prvDocumentCheckJobs).values({
    id: jobId,
    tenantId: sql`${currentTenantId}`,
    ownerOrgId: orgId,
    recordType: type,
    recordId,
    checkNo,
  });
  await outbox.emit(tx, privateDocumentCheckRequestedV1, {
    aggregateId: jobId,
    aggregateVersion: 1,
    actor: { type: 'organisation', id: orgId },
    payload: { job_id: jobId, org_id: orgId },
  });
}
