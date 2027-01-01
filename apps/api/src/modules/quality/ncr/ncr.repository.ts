import { and, asc, desc, eq, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import {
  locationNodes,
  ncrResponses,
  ncrs,
  participants,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import type { NcrReach } from './ncr.access.js';

export type NcrRow = typeof ncrs.$inferSelect;
export type ResponseRow = typeof ncrResponses.$inferSelect;

/** A report with the path of its place, which the policy reads. */
export type StoredNcr = NcrRow & { readonly locationPath: string | null };

export type NcrChanges = Partial<typeof ncrs.$inferInsert>;

export interface NcrFilter {
  readonly status?: string | undefined;
  readonly severity?: string | undefined;
  readonly after?: InstantPosition | undefined;
}

/** A company on the project, as the report's rules need it. */
export interface Party {
  readonly participantId: string;
  readonly partyType: string;
  readonly signsIn: boolean;
}

/** `seesNcr`, as a condition: the companies first, then the trade and the place. */
function withinReach(reach: NcrReach) {
  const own = reach.organisationId;
  const issued = and(
    ne(ncrs.status, 'draft'),
    reach.readsEveryIssued
      ? undefined
      : or(eq(ncrs.respondingOrgId, own), eq(ncrs.responsibleOrgId, own)),
  );
  const company = or(eq(ncrs.issuerOrgId, own), eq(ncrs.reviewerOrgId, own), issued);
  const at = (places: readonly string[]) =>
    places.length === 0 ? sql`false` : inArray(ncrs.locationNodeId, [...places]);
  const codes = [...reach.own.keys()];
  const scope = or(
    ...[...reach.own].map(([code, places]) => and(eq(ncrs.disciplineCode, code), at(places))),
    codes.length === 0
      ? at(reach.other)
      : and(notInArray(ncrs.disciplineCode, codes), at(reach.other)),
  );
  return and(company, scope);
}

/** Every read and write of the NCR tables. Each call runs inside `withScope`. */
export class NcrRepository {
  async find(
    tx: TenantTransaction,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<StoredNcr | null> {
    if (options.lock) {
      await tx.select({ id: ncrs.id }).from(ncrs).where(eq(ncrs.id, id)).for('update');
    }
    const [row] = await this.selected(tx).where(eq(ncrs.id, id));
    return row ? { ...row.ncr, locationPath: row.locationPath } : null;
  }

  async list(
    tx: TenantTransaction,
    projectId: string,
    reach: NcrReach,
    filter: NcrFilter,
    limit: number,
  ): Promise<(StoredNcr & { readonly position: InstantPosition })[]> {
    const { status, severity, after } = filter;
    const rows = await this.selected(tx)
      .where(
        and(
          eq(ncrs.projectId, projectId),
          withinReach(reach),
          status === undefined ? undefined : eq(ncrs.status, status),
          severity === undefined ? undefined : eq(ncrs.severity, severity),
          after === undefined
            ? undefined
            : sql`(${ncrs.createdAt}, ${ncrs.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(ncrs.createdAt), desc(ncrs.id))
      .limit(limit);
    return rows.map((row) => ({
      ...row.ncr,
      locationPath: row.locationPath,
      position: { at: row.at, id: row.ncr.id },
    }));
  }

  async insert(tx: TenantTransaction, row: typeof ncrs.$inferInsert): Promise<void> {
    await tx.insert(ncrs).values(row);
  }

  async update(tx: TenantTransaction, id: string, changes: NcrChanges): Promise<void> {
    await tx.update(ncrs).set(changes).where(eq(ncrs.id, id));
  }

  /** Every round, oldest first. */
  responses(tx: TenantTransaction, ncrId: string): Promise<ResponseRow[]> {
    return tx
      .select()
      .from(ncrResponses)
      .where(eq(ncrResponses.ncrId, ncrId))
      .orderBy(asc(ncrResponses.cycleNo));
  }

  async insertResponse(
    tx: TenantTransaction,
    row: typeof ncrResponses.$inferInsert,
  ): Promise<void> {
    await tx.insert(ncrResponses).values(row);
  }

  async decideResponse(
    tx: TenantTransaction,
    id: string,
    decided: Pick<ResponseRow, 'decision' | 'decidedBy' | 'decidedAt' | 'decisionComment'>,
  ): Promise<void> {
    await tx.update(ncrResponses).set(decided).where(eq(ncrResponses.id, id));
  }

  /** The companies appointed on the project in one of these roles, once each. */
  async parties(
    tx: TenantTransaction,
    projectId: string,
    partyTypes: readonly string[],
  ): Promise<{ id: string; signsIn: boolean }[]> {
    const rows = await tx
      .select({ id: participants.organisationId, accessMode: participants.accessMode })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          inArray(participants.partyType, [...partyTypes]),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(participants.createdAt, participants.id);
    const byId = new Map(rows.map((row) => [row.id, row.accessMode === 'user']));
    return [...byId].map(([id, signsIn]) => ({ id, signsIn }));
  }

  /** The company's active appointment on the project, or null. */
  async party(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<Party | null> {
    const [row] = await tx
      .select({
        participantId: participants.id,
        partyType: participants.partyType,
        accessMode: participants.accessMode,
      })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, organisationId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(participants.createdAt, participants.id)
      .limit(1);
    if (!row) return null;
    const { accessMode, ...party } = row;
    return { ...party, signsIn: accessMode === 'user' };
  }

  private selected(tx: TenantTransaction) {
    return tx
      .select({
        ncr: ncrs,
        locationPath: locationNodes.path,
        at: exactInstant(ncrs.createdAt),
      })
      .from(ncrs)
      .leftJoin(locationNodes, eq(locationNodes.id, ncrs.locationNodeId));
  }
}
