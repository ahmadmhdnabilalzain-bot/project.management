/** Every read and write of the incident tables. Each call runs inside `withScope`. */
import type { IncidentStatus } from '@pm/contracts';
import { and, asc, desc, eq, exists, inArray, or, sql } from 'drizzle-orm';
import {
  incidentCases,
  incidents,
  locationNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import { HsePlaces } from '../hse.places.repository.js';

export type IncidentRow = typeof incidents.$inferSelect;
export type CaseRow = typeof incidentCases.$inferSelect;
export type StoredIncident = IncidentRow & { readonly locationPath: string };

export interface IncidentReach {
  readonly organisationId: string;
  /** Whether other companies' incidents are read too, or only those that involve this one. */
  readonly everyIncident: boolean;
  /** The places at which this caller reads its own company's incidents, and other companies'. */
  readonly ownPlaces: readonly string[];
  readonly otherPlaces: readonly string[];
}

export class IncidentRepository extends HsePlaces {
  async insert(
    tx: TenantTransaction,
    incident: typeof incidents.$inferInsert,
    cases: readonly (typeof incidentCases.$inferInsert)[],
  ): Promise<void> {
    await tx.insert(incidents).values(incident);
    if (cases.length > 0) await tx.insert(incidentCases).values([...cases]);
  }

  /** Whether the company employs one of the injured. */
  async employsInjured(
    tx: TenantTransaction,
    incidentId: string,
    organisationId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: incidentCases.id })
      .from(incidentCases)
      .where(
        and(
          eq(incidentCases.incidentId, incidentId),
          eq(incidentCases.employerOrgId, organisationId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async find(tx: TenantTransaction, id: string): Promise<StoredIncident | null> {
    const [row] = await this.withPlace(tx).where(eq(incidents.id, id));
    return row ? { ...row.incident, locationPath: row.locationPath } : null;
  }

  async cases(tx: TenantTransaction, incidentId: string): Promise<CaseRow[]> {
    return tx
      .select()
      .from(incidentCases)
      .where(eq(incidentCases.incidentId, incidentId))
      .orderBy(asc(incidentCases.caseNo));
  }

  async list(
    tx: TenantTransaction,
    projectId: string,
    reach: IncidentReach,
    filter: {
      readonly status?: IncidentStatus | undefined;
      readonly after?: InstantPosition | undefined;
    },
    limit: number,
  ): Promise<(StoredIncident & { readonly position: InstantPosition })[]> {
    const { ownerOrgId, locationNodeId, reportedAt, id, status } = incidents;
    const at = (places: readonly string[]) =>
      places.length === 0 ? sql`false` : inArray(locationNodeId, [...places]);
    const employs = exists(
      tx
        .select({ one: sql`1` })
        .from(incidentCases)
        .where(
          and(
            eq(incidentCases.incidentId, incidents.id),
            eq(incidentCases.employerOrgId, reach.organisationId),
          ),
        ),
    );
    const { after } = filter;
    const rows = await this.withPlace(tx)
      .where(
        and(
          eq(incidents.projectId, projectId),
          or(
            and(eq(ownerOrgId, reach.organisationId), at(reach.ownPlaces)),
            and(reach.everyIncident ? undefined : employs, at(reach.otherPlaces)),
          ),
          filter.status === undefined ? undefined : eq(status, filter.status),
          after === undefined
            ? undefined
            : sql`(${reportedAt}, ${id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(reportedAt), desc(id))
      .limit(limit);
    return rows.map((row) => ({
      ...row.incident,
      locationPath: row.locationPath,
      position: { at: row.position, id: row.incident.id },
    }));
  }

  private withPlace(tx: TenantTransaction) {
    return tx
      .select({
        incident: incidents,
        locationPath: locationNodes.path,
        position: exactInstant(incidents.reportedAt),
      })
      .from(incidents)
      .innerJoin(locationNodes, eq(locationNodes.id, incidents.locationNodeId));
  }
}
