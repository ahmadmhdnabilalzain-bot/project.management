import { and, eq, isNull, sql } from 'drizzle-orm';
import type { CivilDate } from '../../../../platform/calendar/index.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { DelegationLink } from '../domain/delegation.js';
import { workflowDelegation } from './schema/delegation-table.js';

export type DelegationRow = typeof workflowDelegation.$inferSelect;
export type NewDelegation = Omit<DelegationRow, 'id' | 'createdAt' | 'revokedAt'>;

export interface RunningRow {
  readonly id: string;
  readonly delegatorUserId: string;
  readonly delegateUserId: string;
  readonly otherName: string;
  readonly startsOn: string;
  readonly endsOn: string;
}

/** Delegations: who has handed their steps to whom. */
export class DelegationRepository {
  /**
   * The delegations of a company that cover a workflow of the bound project on a day. Read through
   * a definer function: the transaction may belong to another company, such as the one that submits.
   */
  async inForce(
    tx: TenantTransaction,
    organisationId: string,
    on: CivilDate,
    /** Null asks for the delegations of every workflow. */
    templateKey: string | null,
  ): Promise<readonly DelegationLink[]> {
    const result = await tx.execute<{ from: string; to: string; templateKey: string | null }>(sql`
      select delegator_user_id as "from", delegate_user_id as "to", template_key as "templateKey"
        from workflow_delegations_in_force(${organisationId}::uuid, ${on}::date)
    `);
    return result.rows
      .filter(
        (row) =>
          templateKey === null || row.templateKey === null || row.templateKey === templateKey,
      )
      .map(({ from, to }) => ({ from, to }));
  }

  /** Whether the user is a member of the project, and for which company. */
  async memberOrganisation(
    tx: TenantTransaction,
    projectId: string,
    userId: string,
  ): Promise<readonly string[]> {
    const result = await tx.execute<{ organisationId: string }>(sql`
      select p.organisation_id as "organisationId"
        from project_members m
        join participants p on p.tenant_id = m.tenant_id and p.id = m.participant_id
        join users u on u.tenant_id = m.tenant_id and u.id = m.user_id
       where m.project_id = ${projectId} and m.user_id = ${userId}
         and m.deleted_at is null and u.deleted_at is null
         and p.status = 'active' and p.access_mode = 'user' and p.deleted_at is null
    `);
    return result.rows.map((row) => row.organisationId);
  }

  /** The others of one company who can sign in to the bound project, by name. */
  async colleaguesOf(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
    userId: string,
  ): Promise<readonly { readonly userId: string; readonly name: string }[]> {
    const result = await tx.execute<{ userId: string; name: string }>(sql`
      select distinct u.id as "userId", u.display_name as "name"
        from project_members m
        join participants p on p.tenant_id = m.tenant_id and p.id = m.participant_id
        join users u on u.tenant_id = m.tenant_id and u.id = m.user_id
       where m.project_id = ${projectId} and p.organisation_id = ${organisationId}
         and m.user_id <> ${userId}
         and m.deleted_at is null and u.deleted_at is null
         and p.status = 'active' and p.access_mode = 'user' and p.deleted_at is null
       order by u.display_name, u.id
    `);
    return result.rows;
  }

  /** Delegations that have not ended, given or received by one person on the bound project. */
  async runningOf(
    tx: TenantTransaction,
    projectId: string,
    userId: string,
    today: CivilDate,
  ): Promise<readonly RunningRow[]> {
    const result = await tx.execute<RunningRow & Record<string, unknown>>(sql`
      select d.id, d.delegator_user_id as "delegatorUserId",
             d.delegate_user_id as "delegateUserId", u.display_name as "otherName",
             d.starts_on::text as "startsOn", d.ends_on::text as "endsOn"
        from ${workflowDelegation} d
        join users u on u.tenant_id = d.tenant_id and u.id =
             case when d.delegator_user_id = ${userId} then d.delegate_user_id
                  else d.delegator_user_id end
       where d.project_id = ${projectId} and d.revoked_at is null and d.ends_on >= ${today}::date
         and ${userId} in (d.delegator_user_id, d.delegate_user_id)
       order by d.starts_on, d.id
    `);
    return result.rows;
  }

  async insert(tx: TenantTransaction, values: NewDelegation): Promise<DelegationRow> {
    const [row] = await tx.insert(workflowDelegation).values(values).returning();
    if (row === undefined) {
      throw new Error('The delegation was not stored.');
    }
    return row;
  }

  /** Ends the delegator's own delegation, or null when there is none of theirs still running. */
  async revoke(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    delegatorUserId: string,
    at: Date,
  ): Promise<DelegationRow | null> {
    const [row] = await tx
      .update(workflowDelegation)
      .set({ revokedAt: at })
      .where(
        and(
          eq(workflowDelegation.id, id),
          eq(workflowDelegation.projectId, projectId),
          eq(workflowDelegation.delegatorUserId, delegatorUserId),
          isNull(workflowDelegation.revokedAt),
        ),
      )
      .returning();
    return row ?? null;
  }
}
