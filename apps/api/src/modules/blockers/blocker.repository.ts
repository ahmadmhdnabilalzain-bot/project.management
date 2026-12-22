import type { PartyType } from '@pm/contracts';
import { and, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import {
  blockers,
  blockerUpdates,
  locationNodes,
  participants,
  wbsNodes,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Blocker, BlockerSourceKind, BlockerStatus } from './blocker.model.js';
import { matching, openSource, partyReach, visible } from './blocker.queries.js';
import type { BlockerVisibility, Participation } from './blocker.visibility.js';

export type NewBlocker = typeof blockers.$inferInsert;

/** The convergence key of a source raise: the columns of `blockers_open_source_uq`. */
export interface SourceKey {
  readonly sourceKind: BlockerSourceKind;
  readonly sourceRefType: NonNullable<Blocker['sourceRefType']>;
  readonly sourceRefId: string;
  readonly ownerOrgId: string;
  readonly blockedOrgId: string;
  readonly blockingOrgId: string;
}

export interface BlockerFilter {
  readonly role?: 'blocked' | 'blocking' | 'all' | undefined;
  readonly status?: BlockerStatus | undefined;
  readonly blockingOrgId?: string | undefined;
  readonly blockedOrgId?: string | undefined;
  readonly locationId?: string | undefined;
  readonly wbsNodeId?: string | undefined;
  readonly neededBefore?: string | undefined;
  readonly sourceKind?: BlockerSourceKind | undefined;
  readonly causeClass?: Blocker['causeClass'] | undefined;
  /** Open and needed before this date. */
  readonly lateOn?: string | undefined;
  readonly after?: { readonly createdAt: Date; readonly id: string } | undefined;
  readonly limit: number;
}

export interface ProjectMember extends Participation {
  readonly organisationId: string;
  readonly accessMode: 'user' | 'record_only';
  readonly authorityKind: string | null;
}

/**
 * The columns of the `Blocker` model and no others, so a new column cannot reach a caller (or a
 * response) without being added here and to the response schema.
 */
const columns = {
  id: blockers.id,
  projectId: blockers.projectId,
  ref: blockers.ref,
  ownerOrgId: blockers.ownerOrgId,
  blockedOrgId: blockers.blockedOrgId,
  blockingOrgId: blockers.blockingOrgId,
  proxyOrgId: blockers.proxyOrgId,
  reasonCategory: blockers.reasonCategory,
  causeClass: blockers.causeClass,
  causeAuthorityKind: blockers.causeAuthorityKind,
  titleEn: blockers.titleEn,
  titleAr: blockers.titleAr,
  description: blockers.description,
  lang: blockers.lang,
  locationId: blockers.locationId,
  wbsNodeId: blockers.wbsNodeId,
  discipline: blockers.discipline,
  impactLevel: blockers.impactLevel,
  crewIdleCount: blockers.crewIdleCount,
  estimatedDelayDays: blockers.estimatedDelayDays,
  neededBy: blockers.neededBy,
  expectedClearDate: blockers.expectedClearDate,
  status: blockers.status,
  hasCost: blockers.hasCost,
  sourceKind: blockers.sourceKind,
  sourceRefType: blockers.sourceRefType,
  sourceRefId: blockers.sourceRefId,
  createdAt: blockers.createdAt,
  updatedAt: blockers.updatedAt,
  rowVersion: blockers.rowVersion,
};

type BlockerRow = Pick<typeof blockers.$inferSelect, keyof typeof columns>;

/** The value lists behind the narrowed types are enforced by the table's CHECK constraints. */
function toBlocker(row: BlockerRow): Blocker {
  return {
    ...row,
    reasonCategory: row.reasonCategory as Blocker['reasonCategory'],
    causeClass: row.causeClass as Blocker['causeClass'],
    impactLevel: row.impactLevel as Blocker['impactLevel'],
    status: row.status as Blocker['status'],
    sourceKind: row.sourceKind as Blocker['sourceKind'],
    sourceRefType: row.sourceRefType as Blocker['sourceRefType'],
    estimatedDelayDays: row.estimatedDelayDays === null ? null : Number(row.estimatedDelayDays),
  };
}

/**
 * The only code that reads or writes the register's tables (`blocker.architecture.test.ts`
 * fails otherwise). Every read of a blocker takes a `BlockerVisibility`, except the two
 * existence probes that keep a raise convergent, which return a boolean and never a row.
 */
export class BlockerRepository {
  /** The live participations of the project's organisations: active or suspended. */
  async members(
    tx: TenantTransaction,
    projectId: string,
    organisationIds: readonly string[],
  ): Promise<readonly ProjectMember[]> {
    return this.memberRows(
      tx,
      projectId,
      inArray(participants.organisationId, [...organisationIds]),
    );
  }

  /**
   * The main contractor that acts for a record-only party: the raiser when it is one (it records
   * its own subcontractors), else the longest appointed. A project can have more than one, and
   * participants do not record who appointed whom.
   */
  async actingMainContractor(
    tx: TenantTransaction,
    projectId: string,
    raiserOrgId: string,
  ): Promise<string | null> {
    const rows = await this.memberRows(
      tx,
      projectId,
      and(
        eq(participants.partyType, 'main_contractor'),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
      ),
    );
    const own = rows.find((row) => row.organisationId === raiserOrgId);
    return (own ?? rows[0])?.organisationId ?? null;
  }

  private async memberRows(
    tx: TenantTransaction,
    projectId: string,
    condition: SQL | undefined,
  ): Promise<ProjectMember[]> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        partyType: participants.partyType,
        status: participants.status,
        accessMode: participants.accessMode,
        authorityKind: participants.authorityKind,
      })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          inArray(participants.status, ['active', 'suspended']),
          isNull(participants.deletedAt),
          condition,
        ),
      )
      .orderBy(participants.createdAt, participants.id);
    return rows as (ProjectMember & { partyType: PartyType })[];
  }

  async locationPath(tx: TenantTransaction, projectId: string, id: string): Promise<string | null> {
    const rows = await tx
      .select({ path: locationNodes.path })
      .from(locationNodes)
      .where(
        and(
          eq(locationNodes.projectId, projectId),
          eq(locationNodes.id, id),
          isNull(locationNodes.deletedAt),
        ),
      );
    return rows[0]?.path ?? null;
  }

  async isActivity(tx: TenantTransaction, projectId: string, id: string): Promise<boolean> {
    const rows = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .where(
        and(
          eq(wbsNodes.projectId, projectId),
          eq(wbsNodes.id, id),
          eq(wbsNodes.nodeType, 'activity'),
          isNull(wbsNodes.deletedAt),
        ),
      );
    return rows.length > 0;
  }

  /** The distinct places of the blockers the organisation can reach, for the location rule. */
  async placesWithin(
    tx: TenantTransaction,
    projectId: string,
    orgId: string,
    oversees: boolean,
  ): Promise<readonly { locationId: string; path: string }[]> {
    return tx
      .selectDistinct({ locationId: locationNodes.id, path: locationNodes.path })
      .from(blockers)
      .innerJoin(locationNodes, eq(locationNodes.id, blockers.locationId))
      .where(and(eq(blockers.projectId, projectId), partyReach(orgId, oversees)));
  }

  async findById(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    id: string,
  ): Promise<Blocker | null> {
    return this.findOne(tx, projectId, visibility, eq(blockers.id, id));
  }

  /**
   * The caller's own earlier raise with this `clientId`. Not narrowed by `blocker:view`: a role
   * that may create and not view still has to get its own record back. It returns no content.
   */
  async findOwnRaise(
    tx: TenantTransaction,
    own: { projectId: string; orgId: string; userId: string; clientId: string },
  ): Promise<{ id: string; ref: string; fingerprint: string | null } | null> {
    const rows = await tx
      .select({ id: blockers.id, ref: blockers.ref, fingerprint: blockers.clientFingerprint })
      .from(blockers)
      .where(
        and(
          eq(blockers.projectId, own.projectId),
          eq(blockers.clientId, own.clientId),
          eq(blockers.ownerOrgId, own.orgId),
          eq(blockers.createdBy, own.userId),
        ),
      );
    return rows[0] ?? null;
  }

  async findOpenBySource(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    key: SourceKey,
  ): Promise<Blocker | null> {
    return this.findOne(tx, projectId, visibility, openSource(key));
  }

  /** Whether any open blocker holds the source key, visible or not. */
  async sourceTaken(tx: TenantTransaction, projectId: string, key: SourceKey): Promise<boolean> {
    const rows = await tx
      .select({ id: blockers.id })
      .from(blockers)
      .where(and(eq(blockers.projectId, projectId), openSource(key)))
      .limit(1);
    return rows.length > 0;
  }

  /** Serialises raises that share a key until the transaction ends. */
  async lock(tx: TenantTransaction, key: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  }

  async visibleIds(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    ids: readonly string[],
  ): Promise<readonly string[]> {
    if (ids.length === 0) return [];
    const rows = await tx
      .select({ id: blockers.id })
      .from(blockers)
      .where(and(visible(projectId, visibility), inArray(blockers.id, [...ids])));
    return rows.map((row) => row.id);
  }

  /** One more row than `limit`, so the caller knows whether another page follows. */
  async list(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    filter: BlockerFilter,
  ): Promise<readonly Blocker[]> {
    const rows = await tx
      .select(columns)
      .from(blockers)
      .where(and(visible(projectId, visibility), matching(visibility.orgId, filter)))
      .orderBy(desc(blockers.createdAt), desc(blockers.id))
      .limit(filter.limit + 1);
    return rows.map(toBlocker);
  }

  async insert(tx: TenantTransaction, row: NewBlocker): Promise<string> {
    const rows = await tx.insert(blockers).values(row).returning({ id: blockers.id });
    const inserted = rows[0];
    if (inserted === undefined) throw new Error('The blocker insert returned no row.');
    return inserted.id;
  }

  async recordRaised(
    tx: TenantTransaction,
    at: { tenantId: string; projectId: string; blockerId: string; userId: string; at: Date },
  ): Promise<void> {
    await tx.insert(blockerUpdates).values({
      tenantId: at.tenantId,
      projectId: at.projectId,
      blockerId: at.blockerId,
      kind: 'raised',
      statusAfter: 'open',
      byUserId: at.userId,
      at: at.at,
    });
  }

  private async findOne(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    condition: SQL | undefined,
  ): Promise<Blocker | null> {
    const rows = await tx
      .select(columns)
      .from(blockers)
      .where(and(visible(projectId, visibility), condition))
      .limit(1);
    return rows[0] === undefined ? null : toBlocker(rows[0]);
  }
}
