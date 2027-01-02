import type { BlockerCauseClass } from '@pm/contracts';
import { distinctDisciplines } from '@pm/policy';
import { and, asc, count, desc, eq, isNotNull, inArray, type SQL, sql } from 'drizzle-orm';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import { blockers, blockerUpdates, locationNodes } from '../../platform/database/schema/index.js';
import {
  childWords,
  type SearchMatch,
  storedWords,
  SEARCH_LIMITS,
} from '../../platform/search/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { exactInstant, type InstantPosition } from '../../platform/http/cursor/instant-position.js';
import type { Blocker, BlockerSourceKind, BlockerStatus } from './blocker.model.js';
import { matching, openSource, partyReach, visible } from './blocker.queries.js';
import { holderHasActed } from './blocker.lifecycle.rules.js';
import { BlockerProjectReads } from './blocker.project-reads.js';
import type { BlockerVisibility } from './blocker.visibility.js';

export type { ProjectMember } from './blocker.project-reads.js';

export type NewBlocker = typeof blockers.$inferInsert;
export type BlockerUpdateRow = typeof blockerUpdates.$inferSelect;

/** The columns a life cycle step or an edit may write: the ones `pm_app` holds UPDATE on. */
export type BlockerChange = Partial<
  Pick<
    NewBlocker,
    | 'status'
    | 'acknowledgedAt'
    | 'acknowledgedBy'
    | 'resolvedAt'
    | 'resolvedBy'
    | 'resolutionBasis'
    | 'closedAt'
    | 'closedBy'
    | 'escalationLevel'
    | 'expectedClearDate'
    | 'cancelReason'
    | 'blockingOrgId'
    | 'proxyOrgId'
    | 'causeClass'
    | 'causeAuthorityKind'
    | 'titleEn'
    | 'titleAr'
    | 'description'
    | 'lang'
    | 'impactLevel'
    | 'crewIdleCount'
    | 'estimatedDelayDays'
    | 'locationId'
  >
> &
  Pick<NewBlocker, 'updatedBy' | 'updatedAt'>;

/** The convergence key of a source raise: the columns of `blockers_open_source_uq`. */
export interface SourceKey {
  readonly sourceKind: BlockerSourceKind;
  readonly sourceRefType: NonNullable<Blocker['sourceRefType']>;
  readonly sourceRefId: string;
  readonly ownerOrgId: string;
  readonly blockedOrgId: string;
  /** Absent when the matrix is to choose: the source then matches whoever holds it. */
  readonly blockingOrgId?: string | undefined;
}

/** A blocker as the list reads it, with the position its cursor would carry. */
export type ListedBlocker = Blocker & { readonly cursorAt: string };

export interface BlockerFilter {
  /** Words in the reference or either title, as typed. */
  readonly q?: string | undefined;
  readonly role?: 'blocked' | 'blocking' | 'all' | undefined;
  readonly status?: BlockerStatus | undefined;
  readonly blockingOrgId?: string | undefined;
  readonly blockedOrgId?: string | undefined;
  /** The place and everything under it. */
  readonly locationId?: string | undefined;
  readonly discipline?: string | undefined;
  readonly wbsNodeId?: string | undefined;
  readonly neededBefore?: string | undefined;
  readonly sourceKind?: BlockerSourceKind | undefined;
  readonly causeClass?: Blocker['causeClass'] | undefined;
  /** Open and needed before this date. */
  readonly lateOn?: string | undefined;
  readonly after?: InstantPosition | undefined;
  readonly limit: number;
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
  acknowledgedAt: blockers.acknowledgedAt,
  resolvedAt: blockers.resolvedAt,
  closedAt: blockers.closedAt,
  escalationLevel: blockers.escalationLevel,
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
/** The open blockers the viewer may see. */
const openAndVisible = (projectId: string, visibility: BlockerVisibility) =>
  and(visible(projectId, visibility), eq(blockers.status, 'open'));

export class BlockerRepository extends BlockerProjectReads {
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

  /** The visible blockers among `ids`. */
  async findVisible(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    ids: readonly string[],
  ): Promise<readonly Blocker[]> {
    if (ids.length === 0) return [];
    const rows = await tx
      .select(columns)
      .from(blockers)
      .where(and(visible(projectId, visibility), inArray(blockers.id, [...ids])));
    return rows.map(toBlocker);
  }

  async findById(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    id: string,
  ): Promise<Blocker | null> {
    return this.findOne(tx, projectId, visibility, eq(blockers.id, id));
  }

  /** Where a blocker sits, for a company that sees it; `null` for one that does not. */
  async placement(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    reach: { readonly orgId: string; readonly oversees: boolean },
  ): Promise<{ locationPath: string | null; discipline: string | null } | null> {
    const [row] = await tx
      .select({ locationId: blockers.locationId, discipline: blockers.discipline })
      .from(blockers)
      .where(
        and(
          eq(blockers.projectId, projectId),
          eq(blockers.id, id),
          partyReach(reach.orgId, reach.oversees),
        ),
      );
    if (row === undefined) return null;
    const locationPath =
      row.locationId === null ? null : await this.locationPath(tx, projectId, row.locationId);
    return { locationPath, discipline: row.discipline };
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

  /**
   * Search's prefilter: of the blockers the caller sees, those whose text holds the words. Hidden
   * ones are not looked at, so that they cannot be told by the time a search takes.
   */
  async matchingIds(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    match: SearchMatch,
  ): Promise<readonly string[]> {
    const words = match(
      blockers.ref,
      storedWords(blockers),
      childWords(blockerUpdates, eq(blockerUpdates.blockerId, blockers.id)),
    );
    const rows = await tx
      .select({ id: blockers.id })
      .from(blockers)
      .where(and(visible(projectId, visibility), words))
      .orderBy(desc(blockers.updatedAt))
      .limit(SEARCH_LIMITS.candidatesReadPerKind);
    return rows.map((row) => row.id);
  }

  /** The history notes of blockers the caller was already found to see. */
  notes(tx: TenantTransaction, ids: readonly string[]) {
    return tx
      .select({ blockerId: blockerUpdates.blockerId, note: blockerUpdates.note })
      .from(blockerUpdates)
      .where(inArray(blockerUpdates.blockerId, [...ids]))
      .orderBy(asc(blockerUpdates.at), asc(blockerUpdates.id));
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
  ): Promise<readonly ListedBlocker[]> {
    const rows = await tx
      .select({ ...columns, cursorAt: exactInstant(blockers.createdAt) })
      .from(blockers)
      .where(and(visible(projectId, visibility), matching(visibility.orgId, filter)))
      .orderBy(desc(blockers.createdAt), desc(blockers.id))
      .limit(filter.limit + 1);
    return rows.map(({ cursorAt, ...row }) => ({ ...toBlocker(row), cursorAt }));
  }

  async insert(tx: TenantTransaction, row: NewBlocker): Promise<string> {
    const rows = await tx.insert(blockers).values(row).returning({ id: blockers.id });
    const inserted = rows[0];
    if (inserted === undefined) throw new Error('The blocker insert returned no row.');
    return inserted.id;
  }

  /**
   * The row as stored, for the event of a change the caller has just made. Not narrowed by
   * `blocker:view`: never return it to a caller.
   */
  async findStored(tx: TenantTransaction, projectId: string, id: string): Promise<Blocker> {
    const rows = await tx
      .select(columns)
      .from(blockers)
      .where(and(eq(blockers.projectId, projectId), eq(blockers.id, id)));
    if (rows[0] === undefined) throw new Error('A blocker disappeared inside its transaction.');
    return toBlocker(rows[0]);
  }

  /** The visible blocker, locked until the transaction ends, so two changes take turns. */
  async lockVisible(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    id: string,
  ): Promise<Blocker | null> {
    const rows = await tx
      .select(columns)
      .from(blockers)
      .where(and(visible(projectId, visibility), eq(blockers.id, id)))
      .for('update');
    return rows[0] === undefined ? null : toBlocker(rows[0]);
  }

  /**
   * Applies a life cycle change to the version the caller read. The caller holds the row locked;
   * the version in the condition still stops a second write should that lock ever go.
   */
  async change(
    tx: TenantTransaction,
    projectId: string,
    held: Pick<Blocker, 'id' | 'rowVersion'>,
    values: BlockerChange,
  ): Promise<void> {
    const changed = await tx
      .update(blockers)
      .set({ ...values, rowVersion: sql`${blockers.rowVersion} + 1` })
      .where(
        and(
          eq(blockers.projectId, projectId),
          eq(blockers.id, held.id),
          eq(blockers.rowVersion, held.rowVersion),
        ),
      )
      .returning({ id: blockers.id });
    if (changed.length === 0) {
      const { rowVersion } = await this.findStored(tx, projectId, held.id);
      throw new StaleVersionError(held.rowVersion, rowVersion);
    }
  }

  /** Who raised it. Not part of the model, so it reaches no response. */
  async raisedBy(tx: TenantTransaction, projectId: string, id: string): Promise<string | null> {
    const rows = await tx
      .select({ createdBy: blockers.createdBy })
      .from(blockers)
      .where(and(eq(blockers.projectId, projectId), eq(blockers.id, id)));
    if (rows[0] === undefined) throw new Error('A blocker disappeared inside its transaction.');
    return rows[0].createdBy;
  }

  /** For a rule about a blocker the caller was already found to reach. */
  async statusOf(tx: TenantTransaction, projectId: string, id: string): Promise<string | null> {
    const rows = await tx
      .select({ status: blockers.status })
      .from(blockers)
      .where(and(eq(blockers.projectId, projectId), eq(blockers.id, id)));
    return rows[0]?.status ?? null;
  }

  /** The companies and activities named by the blockers the caller sees. */
  async referenced(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
  ): Promise<{ readonly companies: Set<string>; readonly activities: Set<string> }> {
    const rows = await tx
      .select({
        owner: blockers.ownerOrgId,
        blocked: blockers.blockedOrgId,
        blocking: blockers.blockingOrgId,
        proxy: blockers.proxyOrgId,
        activity: blockers.wbsNodeId,
      })
      .from(blockers)
      .where(visible(projectId, visibility));
    return {
      companies: new Set(
        rows.flatMap((row) => [row.owner, row.blocked, row.blocking, row.proxy ?? row.owner]),
      ),
      activities: new Set(rows.flatMap((row) => row.activity ?? [])),
    };
  }

  /**
   * The disciplines among the visible blockers, for the register's trade filter: one entry each,
   * in one of the spellings that stand on the records.
   */
  async disciplines(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
  ): Promise<readonly string[]> {
    const rows = await tx
      .selectDistinct({ discipline: blockers.discipline })
      .from(blockers)
      .where(and(visible(projectId, visibility), isNotNull(blockers.discipline)))
      .orderBy(asc(blockers.discipline));
    return distinctDisciplines(rows.flatMap((row) => row.discipline ?? []));
  }

  /**
   * The place and discipline of a blocker within the company's reach, for the policy to decide
   * on. `null` for a blocker that company has nothing to do with.
   */
  async placeOfReachable(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    { orgId, oversees }: { readonly orgId: string; readonly oversees: boolean },
  ): Promise<{ locationPath: string | null; discipline: string | null } | null> {
    const rows = await tx
      .select({ locationId: blockers.locationId, discipline: blockers.discipline })
      .from(blockers)
      .where(
        and(eq(blockers.projectId, projectId), eq(blockers.id, id), partyReach(orgId, oversees)),
      );
    const found = rows[0];
    if (found === undefined) return null;
    const locationPath =
      found.locationId === null ? null : await this.placePath(tx, projectId, found.locationId);
    return { locationPath, discipline: found.discipline };
  }

  /** The history of a blocker the caller has already been shown, oldest first. */
  async history(
    tx: TenantTransaction,
    projectId: string,
    blockerId: string,
  ): Promise<readonly BlockerUpdateRow[]> {
    return tx
      .select()
      .from(blockerUpdates)
      .where(and(eq(blockerUpdates.projectId, projectId), eq(blockerUpdates.blockerId, blockerId)))
      .orderBy(asc(blockerUpdates.at), asc(blockerUpdates.id));
  }

  /** Who raised a blocker, and whether the company that holds it has yet to act on it. */
  async authorship(
    tx: TenantTransaction,
    projectId: string,
    id: string,
  ): Promise<{ createdBy: string | null; ownerOrgId: string; untouched: boolean } | null> {
    const rows = await tx
      .select({
        createdBy: blockers.createdBy,
        ownerOrgId: blockers.ownerOrgId,
        status: blockers.status,
      })
      .from(blockers)
      .where(and(eq(blockers.projectId, projectId), eq(blockers.id, id)));
    const found = rows[0];
    if (found === undefined) return null;
    // The history, not the row: a reassignment or a reopening clears what the holder did from it.
    const acted = holderHasActed(await this.history(tx, projectId, id));
    const { status, ...who } = found;
    return { ...who, untouched: status === 'open' && !acted };
  }

  async recordUpdate(
    tx: TenantTransaction,
    row: typeof blockerUpdates.$inferInsert,
  ): Promise<void> {
    await tx.insert(blockerUpdates).values(row);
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

  /** For the owner's brief: how many are open for each cause, and how many are late. */
  async openByCause(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    today: string,
  ) {
    const rows = await tx
      .select({
        causeClass: blockers.causeClass,
        open: count(),
        late: sql<number>`count(*) FILTER (WHERE ${blockers.neededBy} < ${today})::int`,
      })
      .from(blockers)
      .where(openAndVisible(projectId, visibility))
      .groupBy(blockers.causeClass)
      .orderBy(asc(blockers.causeClass));
    // A blocker is never `neutral`: that cause comes from the daily logs.
    return rows.map((row) => ({
      ...row,
      causeClass: row.causeClass as Exclude<BlockerCauseClass, 'neutral'>,
    }));
  }

  /** The worst first: work stopped before high impact, and the longest open within each. */
  async worstOpen(
    tx: TenantTransaction,
    projectId: string,
    visibility: BlockerVisibility,
    limit: number,
  ) {
    const where = openAndVisible(projectId, visibility);
    const [totals] = await tx.select({ total: count() }).from(blockers).where(where);
    const rows = await tx
      .select({
        id: blockers.id,
        ref: blockers.ref,
        titleEn: blockers.titleEn,
        titleAr: blockers.titleAr,
        blockedOrgId: blockers.blockedOrgId,
        blockingOrgId: blockers.blockingOrgId,
        impactLevel: blockers.impactLevel,
        neededBy: blockers.neededBy,
      })
      .from(blockers)
      .where(where)
      .orderBy(
        sql`array_position(ARRAY['stopped','high','medium','low'], ${blockers.impactLevel})`,
        asc(blockers.createdAt),
        asc(blockers.id),
      )
      .limit(limit);
    return {
      total: totals?.total ?? 0,
      rows: rows.map((row) => ({ ...row, impactLevel: row.impactLevel as Blocker['impactLevel'] })),
    };
  }
}
