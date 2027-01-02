/** Every read and write of the incident tables. Each call runs inside `withScope`. */
import { type IncidentStatus, partyClassOf, type PartyType } from '@pm/contracts';
import { and, asc, desc, eq, exists, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  incidentActions,
  incidentCases,
  incidentClassHistory,
  incidents,
  locationNodes,
  participants,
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
/** One incident with the company that handles it besides the one that reported it. */
export type FoundIncident = StoredIncident & {
  /**
   * The project’s main contractor. Null when the reporter is a main contractor itself, or when
   * the project has several: one main contractor never works on another’s incident.
   */
  readonly siteContractorOrgId: string | null;
};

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

  /** Whether the company employs one of the injured, or owns an action. */
  async involves(
    tx: TenantTransaction,
    incidentId: string,
    organisationId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: incidents.id })
      .from(incidents)
      .where(and(eq(incidents.id, incidentId), this.involving(tx, organisationId)));
    return rows.length > 0;
  }

  /**
   * Whether the company can ever say that an action is done: a contractor with a login. The
   * client side and the consultants hold no right to, and a record-only company has no user.
   */
  async canOwnAction(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ partyType: participants.partyType, accessMode: participants.accessMode })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, organisationId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.some(
      (row) =>
        row.accessMode === 'user' &&
        ['contractor', 'subcontractor'].includes(partyClassOf(row.partyType as PartyType)),
    );
  }

  /**
   * Holds the incident until the transaction ends, so that two writers never decide on each
   * other's old facts. Call it before reading what the write depends on.
   */
  async lock(tx: TenantTransaction, incidentId: string): Promise<void> {
    await tx
      .select({ id: incidents.id })
      .from(incidents)
      .where(eq(incidents.id, incidentId))
      .for('update');
  }

  /** Whether the event was ever given one of these classes, whatever it has now. */
  async wasClassed(
    tx: TenantTransaction,
    incidentId: string,
    classes: readonly string[],
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: incidentClassHistory.id })
      .from(incidentClassHistory)
      .where(
        and(
          eq(incidentClassHistory.incidentId, incidentId),
          isNull(incidentClassHistory.caseId),
          inArray(incidentClassHistory.classAfter, [...classes]),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /** One change of one incident at the version the caller read. `false`: somebody was first. */
  async change(
    tx: TenantTransaction,
    id: string,
    rowVersion: number,
    values: Partial<typeof incidents.$inferInsert>,
  ): Promise<boolean> {
    const changed = await tx
      .update(incidents)
      .set({ ...values, rowVersion: sql`${incidents.rowVersion} + 1` })
      .where(and(eq(incidents.id, id), eq(incidents.rowVersion, rowVersion)))
      .returning({ id: incidents.id });
    return changed.length > 0;
  }

  private involving(tx: TenantTransaction, organisationId: string) {
    return or(
      exists(
        tx
          .select({ one: sql`1` })
          .from(incidentCases)
          .where(
            and(
              eq(incidentCases.incidentId, incidents.id),
              eq(incidentCases.employerOrgId, organisationId),
            ),
          ),
      ),
      exists(
        tx
          .select({ one: sql`1` })
          .from(incidentActions)
          .where(
            and(
              eq(incidentActions.incidentId, incidents.id),
              eq(incidentActions.ownerOrgId, organisationId),
            ),
          ),
      ),
    );
  }

  async find(tx: TenantTransaction, id: string): Promise<FoundIncident | null> {
    const [row] = await this.withPlace(tx).where(eq(incidents.id, id));
    if (!row) return null;
    const { incident, locationPath } = row;
    const siteContractorOrgId = await this.siteContractor(tx, incident);
    return { ...incident, locationPath, siteContractorOrgId };
  }

  private async siteContractor(
    tx: TenantTransaction,
    incident: IncidentRow,
  ): Promise<string | null> {
    const rows = await tx
      .select({ organisationId: participants.organisationId, status: participants.status })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, incident.projectId),
          eq(participants.partyType, 'main_contractor'),
          ne(participants.status, 'removed'),
          isNull(participants.deletedAt),
        ),
      );
    if (rows.some((row) => row.organisationId === incident.ownerOrgId)) return null;
    const [only, ...others] = rows.filter((row) => row.status === 'active');
    return only && others.length === 0 ? only.organisationId : null;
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
    const { after } = filter;
    const rows = await this.withPlace(tx)
      .where(
        and(
          eq(incidents.projectId, projectId),
          or(
            and(eq(ownerOrgId, reach.organisationId), at(reach.ownPlaces)),
            and(
              reach.everyIncident ? undefined : this.involving(tx, reach.organisationId),
              at(reach.otherPlaces),
            ),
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
