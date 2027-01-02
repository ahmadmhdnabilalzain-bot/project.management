import type { ListSnagsQuery, SnagStatus } from '@pm/contracts';
import { and, asc, desc, eq, gt, inArray, isNull, like, notInArray, or, sql } from 'drizzle-orm';
import {
  attachments,
  locationNodes,
  participants,
  projectMembers,
  snagLists,
  snags,
  snagStatusHistory,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import type { SnagReach } from './snag.access.js';

export const SNAG_RECORD_TYPE = 'snag';

export type SnagRow = typeof snags.$inferSelect;
export type StoredSnag = SnagRow & { readonly locationPath: string | null };
export type SnagListRow = typeof snagLists.$inferSelect;
export type SnagChanges = Partial<typeof snags.$inferInsert>;
export type SnagFilter = Pick<ListSnagsQuery, 'snagListId' | 'status'> & {
  readonly after?: InstantPosition | undefined;
};

/** `seesSnag`, as a condition. */
function withinReach(reach: SnagReach) {
  const at = (places: readonly string[]) =>
    places.length === 0 ? sql`false` : inArray(snags.locationNodeId, [...places]);
  const codes = [...reach.own.keys()];
  const scope = or(
    ...[...reach.own].map(([code, places]) => and(eq(snags.disciplineCode, code), at(places))),
    codes.length === 0
      ? at(reach.other)
      : and(notInArray(snags.disciplineCode, codes), at(reach.other)),
  );
  return scope;
}

/** Every read and write of the snag tables. Each call runs inside `withScope`. */
export class SnagRepository {
  async find(
    tx: TenantTransaction,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<StoredSnag | null> {
    if (options.lock) {
      await tx.select({ id: snags.id }).from(snags).where(eq(snags.id, id)).for('update');
    }
    const [row] = await this.selected(tx).where(eq(snags.id, id));
    return row ? { ...row.snag, locationPath: row.locationPath } : null;
  }

  async findMany(tx: TenantTransaction, ids: readonly string[]): Promise<StoredSnag[]> {
    const rows = await this.selected(tx).where(inArray(snags.id, [...ids]));
    return rows.map((row) => ({ ...row.snag, locationPath: row.locationPath }));
  }

  async list(
    tx: TenantTransaction,
    projectId: string,
    reach: SnagReach,
    { snagListId, status, after }: SnagFilter,
    limit: number,
  ): Promise<(StoredSnag & { readonly position: InstantPosition })[]> {
    const rows = await this.selected(tx)
      .where(
        and(
          eq(snags.projectId, projectId),
          withinReach(reach),
          snagListId === undefined ? undefined : eq(snags.snagListId, snagListId),
          status === undefined ? undefined : eq(snags.status, status),
          after === undefined
            ? undefined
            : sql`(${snags.createdAt}, ${snags.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(snags.createdAt), desc(snags.id))
      .limit(limit);
    return rows.map((row) => ({
      ...row.snag,
      locationPath: row.locationPath,
      position: { at: row.at, id: row.snag.id },
    }));
  }

  async insert(tx: TenantTransaction, row: typeof snags.$inferInsert): Promise<void> {
    await tx.insert(snags).values(row);
  }

  async update(tx: TenantTransaction, id: string, changes: SnagChanges): Promise<void> {
    await tx.update(snags).set(changes).where(eq(snags.id, id));
  }

  async addHistory(
    tx: TenantTransaction,
    snag: Pick<SnagRow, 'tenantId' | 'projectId' | 'id'>,
    move: {
      from: SnagStatus | null;
      to: SnagStatus;
      at: Date;
      byUser: string;
      comment?: string | null;
    },
  ): Promise<void> {
    await tx.insert(snagStatusHistory).values({
      tenantId: snag.tenantId,
      projectId: snag.projectId,
      snagId: snag.id,
      fromStatus: move.from,
      toStatus: move.to,
      at: move.at,
      byUser: move.byUser,
      comment: move.comment ?? null,
    });
  }

  history(tx: TenantTransaction, snagId: string) {
    return tx
      .select()
      .from(snagStatusHistory)
      .where(eq(snagStatusHistory.snagId, snagId))
      .orderBy(asc(snagStatusHistory.at), asc(snagStatusHistory.id));
  }

  /** The moves of every snag of a list that the reach covers, oldest first. */
  listHistory(tx: TenantTransaction, reach: SnagReach, snagListId: string) {
    return tx
      .select({
        snagId: snagStatusHistory.snagId,
        to: snagStatusHistory.toStatus,
        at: snagStatusHistory.at,
      })
      .from(snagStatusHistory)
      .innerJoin(snags, eq(snags.id, snagStatusHistory.snagId))
      .where(and(eq(snags.snagListId, snagListId), withinReach(reach)))
      .orderBy(asc(snagStatusHistory.at), asc(snagStatusHistory.id));
  }

  lists(tx: TenantTransaction, projectId: string, limit: number): Promise<SnagListRow[]> {
    return tx
      .select()
      .from(snagLists)
      .where(eq(snagLists.projectId, projectId))
      .orderBy(desc(snagLists.createdAt), desc(snagLists.id))
      .limit(limit);
  }

  async findList(tx: TenantTransaction, projectId: string, id: string) {
    const [row] = await tx
      .select()
      .from(snagLists)
      .where(and(eq(snagLists.projectId, projectId), eq(snagLists.id, id)));
    return row ?? null;
  }

  async insertList(tx: TenantTransaction, row: typeof snagLists.$inferInsert): Promise<void> {
    await tx.insert(snagLists).values(row);
  }

  /** The companies appointed to do work on the project, once each. */
  async workingParties(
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

  /** A clean photo that someone of the company added after the moment given (R-44). */
  async hasPhotoSince(
    tx: TenantTransaction,
    snag: Pick<SnagRow, 'id' | 'projectId'>,
    organisationId: string,
    since: Date,
  ): Promise<boolean> {
    const staff = tx
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .where(
        and(
          eq(projectMembers.projectId, snag.projectId),
          eq(participants.organisationId, organisationId),
        ),
      );
    const [row] = await tx
      .select({ id: attachments.id })
      .from(attachments)
      .where(
        and(
          eq(attachments.recordType, SNAG_RECORD_TYPE),
          eq(attachments.recordId, snag.id),
          eq(attachments.status, 'clean'),
          like(attachments.declaredContentType, 'image/%'),
          gt(attachments.createdAt, since),
          inArray(attachments.uploadedBy, staff),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  private selected(tx: TenantTransaction) {
    return tx
      .select({ snag: snags, locationPath: locationNodes.path, at: exactInstant(snags.createdAt) })
      .from(snags)
      .leftJoin(locationNodes, eq(locationNodes.id, snags.locationNodeId));
  }
}
