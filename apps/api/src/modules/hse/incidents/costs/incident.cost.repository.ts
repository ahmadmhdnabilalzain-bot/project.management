/** The cost entries of incidents. The database returns only those of the caller's contracts. */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import {
  incidentCosts,
  incidents,
  participants,
} from '../../../../platform/database/schema/index.js';

export type CostRow = typeof incidentCosts.$inferSelect;
export type NewCost = typeof incidentCosts.$inferInsert;
export type CostChange = Partial<Omit<NewCost, 'id' | 'rowVersion'>>;

export interface CostedIncident {
  readonly id: string;
  /** The company that reported it, which holds the record of any injured person. */
  readonly ownerOrgId: string;
  readonly status: string;
  readonly occurredAt: Date;
  readonly locationPath: string;
}

export class IncidentCostRepository {
  /** The facts the costs need, and nothing an incident says. */
  async incident(
    tx: TenantTransaction,
    projectId: string,
    incidentId: string,
  ): Promise<CostedIncident | undefined> {
    const rows = await tx
      .select({
        id: incidents.id,
        ownerOrgId: incidents.ownerOrgId,
        status: incidents.status,
        occurredAt: incidents.occurredAt,
        locationPath: sql<string>`(select n.path::text from location_nodes n where n.id = ${incidents.locationNodeId})`,
      })
      .from(incidents)
      .where(and(eq(incidents.projectId, projectId), eq(incidents.id, incidentId)));
    return rows[0];
  }

  /** The company's live participants on the project. */
  async participantsOf(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<readonly string[]> {
    const rows = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, organisationId),
          isNull(participants.deletedAt),
        ),
      );
    return rows.map((row) => row.id);
  }

  list(tx: TenantTransaction, incidentId: string): Promise<CostRow[]> {
    return tx
      .select()
      .from(incidentCosts)
      .where(eq(incidentCosts.incidentId, incidentId))
      .orderBy(asc(incidentCosts.incurredOn), asc(incidentCosts.createdAt), asc(incidentCosts.id));
  }

  async find(
    tx: TenantTransaction,
    incidentId: string,
    entryId: string,
  ): Promise<CostRow | undefined> {
    const rows = await tx
      .select()
      .from(incidentCosts)
      .where(and(eq(incidentCosts.incidentId, incidentId), eq(incidentCosts.id, entryId)));
    return rows[0];
  }

  async add(tx: TenantTransaction, row: NewCost): Promise<void> {
    await tx.insert(incidentCosts).values(row);
  }

  /** False when the entry moved on since `rowVersion`. */
  async change(
    tx: TenantTransaction,
    entry: { readonly id: string; readonly rowVersion: number },
    set: CostChange,
  ): Promise<boolean> {
    const rows = await tx
      .update(incidentCosts)
      .set({ ...set, rowVersion: entry.rowVersion + 1 })
      .where(and(eq(incidentCosts.id, entry.id), eq(incidentCosts.rowVersion, entry.rowVersion)))
      .returning({ id: incidentCosts.id });
    return rows.length === 1;
  }
}
