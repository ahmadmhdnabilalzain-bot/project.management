import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { ClassKey } from './tables.js';

export interface OpenWorkItemInput {
  readonly key: ClassKey;
  readonly instanceId: string;
  readonly stepId: string;
  readonly stepKey: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly ownerOrganisationId: string;
  readonly ownerUserId: string;
  readonly dueAt: Date | null;
}

/**
 * The engine's only way to create and close work items (ADR-0014 D4, rule R10). A work item is
 * private to its owner's organisation, so the organisation that decides a step cannot write it
 * directly; the two SECURITY DEFINER functions of migration 0007 do, with the tenant and project
 * taken from the transaction's own settings and never from an argument. The caller needs no
 * privilege on the work-item tables for this.
 */
export class WorkItemGateway {
  async open(tx: TenantTransaction, input: OpenWorkItemInput): Promise<void> {
    await tx.execute(sql`
      select workflow_work_item_open(
        ${input.key.recordClass}, ${input.instanceId}::uuid, ${input.stepId}::uuid, ${input.stepKey},
        ${input.recordType}, ${input.recordId}::uuid, ${input.key.contractId}::uuid,
        ${input.ownerOrganisationId}::uuid, ${input.ownerUserId}::uuid, ${input.dueAt}::timestamptz
      )
    `);
  }

  /** Closes every open item of a step; returns how many changed. */
  async close(
    tx: TenantTransaction,
    stepId: string,
    status: 'closed' | 'cancelled',
  ): Promise<number> {
    const result = await tx.execute<{ closed: number }>(
      sql`select workflow_work_item_close(${stepId}::uuid, ${status}) as closed`,
    );
    return result.rows[0]?.closed ?? 0;
  }
}
