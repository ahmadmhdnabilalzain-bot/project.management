import { PROBLEM_CODES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { DomainError } from '../../../../platform/errors/domain-error.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { ClassKey } from './tables.js';

/** SQLSTATE of the work-item functions: the caller's appointment on the contract no longer counts. */
const NO_ACCESS_STATE = 'WF001';
const HTTP_FORBIDDEN = 403;

/** The timer's queue stores `code`, so a tick that loses access is told apart from a fault. */
export class WorkItemAccessError extends DomainError {
  constructor(
    readonly stepId: string,
    options: { readonly cause: unknown },
  ) {
    super(PROBLEM_CODES.noAccess, HTTP_FORBIDDEN, 'You can no longer act on this step.', options);
  }
}

async function namingNoAccess<T>(stepId: string, run: () => PromiseLike<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const { code, cause } = error as { code?: unknown; cause?: { code?: unknown } };
    if (code === NO_ACCESS_STATE || cause?.code === NO_ACCESS_STATE) {
      throw new WorkItemAccessError(stepId, { cause: error });
    }
    throw error;
  }
}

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
 * directly; the SECURITY DEFINER functions of the engine do, with the tenant and project
 * taken from the transaction's own settings and never from an argument. The caller needs no
 * privilege on the work-item tables for this.
 */
export class WorkItemGateway {
  async open(tx: TenantTransaction, input: OpenWorkItemInput): Promise<void> {
    await namingNoAccess(input.stepId, () =>
      tx.execute(sql`
        select workflow_work_item_open(
          ${input.key.recordClass}, ${input.instanceId}::uuid, ${input.stepId}::uuid, ${input.stepKey},
          ${input.recordType}, ${input.recordId}::uuid, ${input.key.contractId}::uuid,
          ${input.ownerOrganisationId}::uuid, ${input.ownerUserId}::uuid, ${input.dueAt}::timestamptz
        )
      `),
    );
  }

  /** Closes every open item of a step, or one person's; returns how many changed. */
  async close(
    tx: TenantTransaction,
    stepId: string,
    status: 'closed' | 'cancelled',
    ownerUserId: string | null = null,
  ): Promise<number> {
    const result = await namingNoAccess(stepId, () =>
      tx.execute<{ closed: number }>(
        sql`select workflow_work_item_close(${stepId}::uuid, ${status}, ${ownerUserId}::uuid) as closed`,
      ),
    );
    return result.rows[0]?.closed ?? 0;
  }

  /**
   * Who holds an open step, by the transaction's tenant and project only. For a caller that binds
   * no organisation, such as the notification planner.
   */
  async openAssignees(
    tx: TenantTransaction,
    stepId: string,
  ): Promise<readonly { userId: string; organisationId: string }[]> {
    const result = await tx.execute<{ userId: string; organisationId: string }>(
      sql`select user_id as "userId", organisation_id as "organisationId"
            from workflow_step_assignees(${stepId}::uuid)`,
    );
    return result.rows;
  }

  /**
   * Who held a step that a withdrawal closed and has been given nothing newer on the record, by
   * the transaction's tenant and project only. For the notification planner.
   */
  /** Whoever sent a record or held a step of it, in any round. Needs no bound organisation. */
  async recordParticipants(
    tx: TenantTransaction,
    record: { readonly type: string; readonly id: string },
  ): Promise<readonly { userId: string; organisationId: string }[]> {
    const result = await tx.execute<{ userId: string; organisationId: string }>(
      sql`select user_id as "userId", organisation_id as "organisationId"
            from workflow_record_participants(${record.type}, ${record.id}::uuid)`,
    );
    return result.rows;
  }

  async withdrawnAssignees(
    tx: TenantTransaction,
    stepId: string,
  ): Promise<readonly { userId: string; organisationId: string }[]> {
    const result = await tx.execute<{ userId: string; organisationId: string }>(
      sql`select user_id as "userId", organisation_id as "organisationId"
            from workflow_withdrawn_step_assignees(${stepId}::uuid)`,
    );
    return result.rows;
  }
}
