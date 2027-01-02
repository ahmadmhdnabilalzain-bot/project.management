/** The rows of the cost decision. The database shows an amount to the contract's companies only. */
import { and, eq, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { participants } from '../../../platform/database/schema/index.js';
import { ncrCostDeciders, ncrCosts } from './persistence/schema.js';

export type StoredCost = typeof ncrCosts.$inferSelect;
export type NewCost = typeof ncrCosts.$inferInsert;

/** A contract the responsible company performs, and whether the caller's seat is its employer. */
export interface PerformedContract {
  readonly contractId: string;
  readonly isCallersToDecide: boolean;
}

export class NcrCostRepository {
  async find(tx: TenantTransaction, ncrId: string): Promise<StoredCost | null> {
    const [row] = await tx.select().from(ncrCosts).where(eq(ncrCosts.ncrId, ncrId));
    return row ?? null;
  }

  async save(tx: TenantTransaction, cost: NewCost): Promise<void> {
    // The report, its contract and its salt stay as first written (the database refuses otherwise).
    const {
      tenantId: _t,
      projectId: _p,
      ncrId: _n,
      contractId: _c,
      traceSalt: _s,
      ...changes
    } = cost;
    await tx
      .insert(ncrCosts)
      .values(cost)
      .onConflictDoUpdate({ target: [ncrCosts.tenantId, ncrCosts.ncrId], set: changes });
  }

  /** The party types of a company on the project, whatever the state of its appointment. */
  async partyTypes(tx: TenantTransaction, projectId: string, orgId: string): Promise<string[]> {
    const rows = await tx
      .select({ partyType: participants.partyType })
      .from(participants)
      .where(and(eq(participants.projectId, projectId), eq(participants.organisationId, orgId)));
    return rows.map((row) => row.partyType);
  }

  async performedBy(
    tx: TenantTransaction,
    projectId: string,
    orgId: string,
    callerParticipantId: string | null,
  ): Promise<PerformedContract[]> {
    const { rows } = await tx.execute<{ contract_id: string; is_caller: boolean }>(sql`
      select performer.contract_id,
             exists (select 1 from contract_party employer
                      where employer.contract_id = performer.contract_id
                        and employer.role = 'employer'
                        and employer.participant_id = ${callerParticipantId}) as is_caller
        from contract_party performer
        join participants p on p.id = performer.participant_id
       where p.organisation_id = ${orgId} and p.project_id = ${projectId}
         and performer.role = 'contractor'
       order by performer.contract_id`);
    return rows.map((row) => ({ contractId: row.contract_id, isCallersToDecide: row.is_caller }));
  }

  async addDecider(
    tx: TenantTransaction,
    decider: typeof ncrCostDeciders.$inferInsert,
  ): Promise<void> {
    await tx.insert(ncrCostDeciders).values(decider);
  }

  async hasDecided(tx: TenantTransaction, ncrId: string, userId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: ncrCostDeciders.id })
      .from(ncrCostDeciders)
      .where(and(eq(ncrCostDeciders.ncrId, ncrId), eq(ncrCostDeciders.userId, userId)))
      .limit(1);
    return rows.length > 0;
  }
}
