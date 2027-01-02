/** Every read and write of the permit tables. Each call runs inside `withScope`. */
import { PTW_RENEWAL_WINDOW_HOURS, type PtwStatus } from '@pm/contracts';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notInArray,
  or,
  sql,
  type SQLWrapper,
} from 'drizzle-orm';
import {
  locationNodes,
  organisations,
  participants,
  projectMembers,
  ptwPermits,
  wbsNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import { PermitLedger } from './permit-ledger.repository.js';
import type { Appointment } from './domain/parties.js';

export type PermitRow = typeof ptwPermits.$inferSelect;
export type StoredPermit = PermitRow & { readonly locationPath: string };

export interface CompanyName {
  readonly en: string;
  readonly ar: string | null;
}

/** Permits that occupy their place: sent, and not over. */
const OCCUPYING: readonly PtwStatus[] = [
  'pending_checks',
  'issued',
  'authorised',
  'active',
  'suspended',
];
/**
 * Whether the company is of the client side or a consultant, by any appointment it has held: its
 * stop is not got round by a company's own approvals (`ptw_permit_stop_holds`).
 */
const overseersStop = (organisationId: SQLWrapper | string, projectId: string) =>
  sql`exists (select 1 from ${participants} where ${participants.projectId} = ${projectId}
    and ${participants.organisationId} = ${organisationId}
    and ${participants.partyClass} in ('developer', 'consultant'))`;

const OVER: readonly PtwStatus[] = ['expired', 'closed'];
const HOUR = 3_600_000;

export interface PermitReach {
  readonly organisationId: string;
  /** The places at which the caller reads their own company's permits, and the others'. */
  readonly ownPlaces: readonly string[];
  readonly otherPlaces: readonly string[];
}

/** The stored rows that read as `status` at `now` (see `effectiveStatus`). */
function shownAs(status: PtwStatus, now: Date) {
  const { status: stored, validTo } = ptwPermits;
  if (status === 'closed') return eq(stored, 'closed');
  const ended = and(notInArray(stored, [...OVER]), lte(validTo, now));
  if (status === 'expired') return or(eq(stored, 'expired'), ended);
  const renewFrom = new Date(now.getTime() + PTW_RENEWAL_WINDOW_HOURS * HOUR);
  if (status === 'renewal_due') {
    return and(eq(stored, 'active'), gt(validTo, now), lte(validTo, renewFrom));
  }
  return and(eq(stored, status), gt(validTo, status === 'active' ? renewFrom : now));
}

export class PermitRepository extends PermitLedger {
  async find(
    tx: TenantTransaction,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<StoredPermit | null> {
    if (options.lock) {
      await tx
        .select({ id: ptwPermits.id })
        .from(ptwPermits)
        .where(eq(ptwPermits.id, id))
        .for('update');
    }
    const [row] = await this.permits(tx).where(eq(ptwPermits.id, id));
    return row ? { ...row.permit, locationPath: row.locationPath } : null;
  }

  async list(
    tx: TenantTransaction,
    projectId: string,
    reach: PermitReach,
    filter: {
      readonly status?: PtwStatus | undefined;
      readonly locationNodeId?: string | undefined;
      readonly after?: InstantPosition | undefined;
    },
    now: Date,
    limit: number,
  ): Promise<(StoredPermit & { readonly position: InstantPosition })[]> {
    const { ownerOrgId, locationNodeId, createdAt, id } = ptwPermits;
    const at = (places: readonly string[]) =>
      places.length === 0 ? sql`false` : inArray(locationNodeId, [...places]);
    const reached = or(
      and(eq(ownerOrgId, reach.organisationId), at(reach.ownPlaces)),
      and(
        ne(ownerOrgId, reach.organisationId),
        // Only a permit that was sent: the same rule as `canSee`.
        isNotNull(ptwPermits.workflowInstanceId),
        at(reach.otherPlaces),
      ),
    );
    const { after } = filter;
    const rows = await this.permits(tx)
      .where(
        and(
          eq(ptwPermits.projectId, projectId),
          reached,
          filter.status === undefined ? undefined : shownAs(filter.status, now),
          filter.locationNodeId === undefined
            ? undefined
            : eq(locationNodeId, filter.locationNodeId),
          after === undefined
            ? undefined
            : sql`(${createdAt}, ${id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(createdAt), desc(id))
      .limit(limit);
    return rows.map((row) => ({
      ...row.permit,
      locationPath: row.locationPath,
      position: { at: row.position, id: row.permit.id },
    }));
  }

  /** Other unfinished permits whose window overlaps this one's, with their places. */
  async overlapping(
    tx: TenantTransaction,
    permit: StoredPermit,
    now: Date,
  ): Promise<StoredPermit[]> {
    const rows = await this.permits(tx)
      .where(
        and(
          eq(ptwPermits.projectId, permit.projectId),
          ne(ptwPermits.id, permit.id),
          inArray(ptwPermits.status, [...OCCUPYING]),
          gt(ptwPermits.validTo, now),
          gt(ptwPermits.validTo, permit.validFrom),
          sql`${ptwPermits.validFrom} < ${permit.validTo.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(asc(ptwPermits.ref));
    return rows.map((row) => ({ ...row.permit, locationPath: row.locationPath }));
  }

  /** Whether a stop in this company's name is one of the client side or a consultant. */
  async isOverseersStop(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<boolean> {
    const { rows } = await tx.execute(
      sql`select ${overseersStop(organisationId, projectId)} as stands`,
    );
    return (rows[0] as { stands: boolean }).stands;
  }

  /** The other permits of the type that the client side or a consultant has stopped. */
  async stoppedByOverseers(
    tx: TenantTransaction,
    permit: StoredPermit,
    now: Date,
  ): Promise<StoredPermit[]> {
    const rows = await this.permits(tx).where(
      and(
        eq(ptwPermits.projectId, permit.projectId),
        ne(ptwPermits.id, permit.id),
        eq(ptwPermits.typeKey, permit.typeKey),
        eq(ptwPermits.status, 'suspended'),
        gt(ptwPermits.validTo, now),
        overseersStop(ptwPermits.suspendedOrgId, permit.projectId),
      ),
    );
    return rows.map((row) => ({ ...row.permit, locationPath: row.locationPath }));
  }

  /** One at a time per project, so two permits cannot both pass the overlap check. */
  async lockPlaces(tx: TenantTransaction, projectId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`ptw.places:${projectId}`}, 0))`,
    );
  }

  async insert(tx: TenantTransaction, row: typeof ptwPermits.$inferInsert): Promise<void> {
    await tx.insert(ptwPermits).values(row);
  }

  async update(
    tx: TenantTransaction,
    id: string,
    changes: Partial<typeof ptwPermits.$inferInsert>,
  ): Promise<number> {
    const [row] = await tx
      .update(ptwPermits)
      .set(changes)
      .where(eq(ptwPermits.id, id))
      .returning({ rowVersion: ptwPermits.rowVersion });
    if (row === undefined) throw new Error(`Permit ${id} was not updated.`);
    return row.rowVersion;
  }

  async places(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<{ readonly id: string; readonly path: string }[]> {
    return tx
      .select({ id: locationNodes.id, path: locationNodes.path })
      .from(locationNodes)
      .where(eq(locationNodes.projectId, projectId));
  }

  async locationPath(tx: TenantTransaction, projectId: string, id: string): Promise<string | null> {
    const [row] = await tx
      .select({ path: locationNodes.path })
      .from(locationNodes)
      .where(
        and(
          eq(locationNodes.projectId, projectId),
          eq(locationNodes.id, id),
          isNull(locationNodes.deletedAt),
        ),
      );
    return row?.path ?? null;
  }

  async isWbsNode(tx: TenantTransaction, projectId: string, id: string): Promise<boolean> {
    const rows = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .where(
        and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.id, id), isNull(wbsNodes.deletedAt)),
      );
    return rows.length > 0;
  }

  /** The company of each of these users who sits on the project. */
  async memberCompanies(
    tx: TenantTransaction,
    projectId: string,
    userIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (userIds.length === 0) return new Map();
    const rows = await tx
      .select({ userId: projectMembers.userId, organisationId: participants.organisationId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          isNull(projectMembers.deletedAt),
          inArray(projectMembers.userId, [...userIds]),
        ),
      );
    return new Map(rows.map((row) => [row.userId, row.organisationId]));
  }

  /** Every appointment of a company on the project, whatever its status. */
  appointments(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<Appointment[]> {
    return tx
      .select({ partyType: participants.partyType, status: participants.status })
      .from(participants)
      .where(
        and(eq(participants.projectId, projectId), eq(participants.organisationId, organisationId)),
      );
  }

  async companyNames(
    tx: TenantTransaction,
    organisationIds: readonly string[],
  ): Promise<Map<string, CompanyName>> {
    if (organisationIds.length === 0) return new Map();
    const rows = await tx
      .select({
        id: organisations.id,
        en: organisations.legalNameEn,
        ar: organisations.legalNameAr,
      })
      .from(organisations)
      .where(inArray(organisations.id, [...new Set(organisationIds)]));
    return new Map(rows.map(({ id, en, ar }) => [id, { en, ar }]));
  }

  private permits(tx: TenantTransaction) {
    return tx
      .select({
        permit: ptwPermits,
        locationPath: locationNodes.path,
        position: exactInstant(ptwPermits.createdAt),
      })
      .from(ptwPermits)
      .innerJoin(locationNodes, eq(locationNodes.id, ptwPermits.locationNodeId));
  }
}
