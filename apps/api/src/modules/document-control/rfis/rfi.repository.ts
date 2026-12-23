import type { RfiEntryKind, RfiState } from '@pm/contracts';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  locationNodes,
  organisations,
  participants,
  rfiAnswers,
  rfiEntries,
  rfis,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import type { Rfi, RfiEntry } from './rfi.model.js';

export interface RfiCriteria {
  readonly states?: readonly RfiState[] | undefined;
  /** Open requests due before this day. */
  readonly overdueOn?: string | undefined;
  /** What waits for this company. */
  readonly waitingOn?: string | undefined;
  readonly after?: InstantPosition | undefined;
  readonly limit: number;
}

export type RfiListRow = Rfi & { readonly cursorAt: string };

const owner = alias(organisations, 'rfi_owner');
const addressed = alias(organisations, 'rfi_addressed');
const subcontractor = alias(organisations, 'rfi_subcontractor');

const selection = {
  row: rfis,
  locationPath: locationNodes.path,
  ownerOrgName: owner.legalNameEn,
  addressedOrgName: addressed.legalNameEn,
  subcontractorOrgName: subcontractor.legalNameEn,
  cursorAt: exactInstant(rfis.createdAt),
};

interface Selected {
  readonly row: typeof rfis.$inferSelect;
  readonly locationPath: string | null;
  readonly ownerOrgName: string;
  readonly addressedOrgName: string;
  readonly subcontractorOrgName: string | null;
  readonly cursorAt: string;
}

const toRfi = ({ row, ...joined }: Selected): RfiListRow => ({ ...(row as Rfi), ...joined });

/** Reads and writes of the two tables. Row security decides what each company gets back. */
export class RfiRepository {
  private rows(tx: TenantTransaction) {
    return tx
      .select(selection)
      .from(rfis)
      .innerJoin(owner, eq(owner.id, rfis.ownerOrgId))
      .innerJoin(addressed, eq(addressed.id, rfis.addressedOrgId))
      .leftJoin(subcontractor, eq(subcontractor.id, rfis.subcontractorOrgId))
      .leftJoin(locationNodes, eq(locationNodes.id, rfis.locationNodeId));
  }

  async find(tx: TenantTransaction, projectId: string, id: string): Promise<Rfi | null> {
    const [row] = await this.rows(tx).where(and(eq(rfis.projectId, projectId), eq(rfis.id, id)));
    return row === undefined ? null : toRfi(row);
  }

  /** The first lock of every command, so that two of them never pass each other. */
  async lock(tx: TenantTransaction, id: string): Promise<void> {
    await tx.select({ id: rfis.id }).from(rfis).where(eq(rfis.id, id)).for('update');
  }

  /** Newest first. */
  async page(
    tx: TenantTransaction,
    projectId: string,
    { states, overdueOn, waitingOn, after, limit }: RfiCriteria,
  ): Promise<readonly RfiListRow[]> {
    const older: SQL | undefined =
      after === undefined
        ? undefined
        : or(
            sql`${rfis.createdAt} < ${after.at}::timestamptz`,
            and(sql`${rfis.createdAt} = ${after.at}::timestamptz`, lt(rfis.id, after.id)),
          );
    const found = await this.rows(tx)
      .where(
        and(
          eq(rfis.projectId, projectId),
          states && inArray(rfis.state, [...states]),
          overdueOn === undefined
            ? undefined
            : and(eq(rfis.state, 'open'), lt(rfis.dueOn, overdueOn)),
          waitingOn === undefined
            ? undefined
            : or(
                and(eq(rfis.state, 'open'), eq(rfis.addressedOrgId, waitingOn)),
                and(
                  inArray(rfis.state, ['clarification_requested', 'answered']),
                  eq(rfis.ownerOrgId, waitingOn),
                ),
              ),
          older,
        ),
      )
      .orderBy(desc(rfis.createdAt), desc(rfis.id))
      .limit(limit);
    return found.map(toRfi);
  }

  /** The place this company opened for an answer it has not sent yet. */
  async openAnswerFiles(
    tx: TenantTransaction,
    rfiId: string,
    ownerOrgId: string,
  ): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: rfiAnswers.id })
      .from(rfiAnswers)
      .leftJoin(rfiEntries, eq(rfiEntries.id, rfiAnswers.id))
      .where(
        and(
          eq(rfiAnswers.rfiId, rfiId),
          eq(rfiAnswers.ownerOrgId, ownerOrgId),
          isNull(rfiEntries.id),
        ),
      );
    return row?.id;
  }

  async entries(tx: TenantTransaction, rfiId: string): Promise<RfiEntry[]> {
    const rows = await tx
      .select({ ...getTableColumns(rfiEntries), filesRecordId: rfiAnswers.id })
      .from(rfiEntries)
      .leftJoin(rfiAnswers, eq(rfiAnswers.id, rfiEntries.id))
      .where(eq(rfiEntries.rfiId, rfiId))
      .orderBy(asc(rfiEntries.createdAt), asc(rfiEntries.id));
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind as RfiEntryKind,
      body: row.body,
      lang: row.lang as 'en' | 'ar',
      orgId: row.orgId,
      costImpact: row.costImpact,
      timeImpact: row.timeImpact,
      createdAt: row.createdAt,
      filesRecordId: row.filesRecordId,
    }));
  }

  /** The other companies now taking part, by name: who signs in, and who is on record only. */
  async otherParties(tx: TenantTransaction, projectId: string, ownOrgId: string) {
    return tx
      .selectDistinct({
        organisationId: participants.organisationId,
        name: organisations.legalNameEn,
        accessMode: participants.accessMode,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          ne(participants.organisationId, ownOrgId),
          eq(participants.status, 'active'),
          sql`${participants.deletedAt} is null`,
        ),
      )
      .orderBy(organisations.legalNameEn, participants.organisationId);
  }

  /** A company on the project that works through the platform. */
  async isWorkingParty(tx: TenantTransaction, projectId: string, orgId: string) {
    const rows = await tx
      .select({ accessMode: participants.accessMode })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, orgId),
          eq(participants.status, 'active'),
          sql`${participants.deletedAt} is null`,
        ),
      );
    return {
      onProject: rows.length > 0,
      signsIn: rows.some((row) => row.accessMode === 'user'),
    };
  }

  async locationPath(
    tx: TenantTransaction,
    projectId: string,
    nodeId: string,
  ): Promise<string | null> {
    const [node] = await tx
      .select({ path: locationNodes.path })
      .from(locationNodes)
      .where(and(eq(locationNodes.projectId, projectId), eq(locationNodes.id, nodeId)));
    return node?.path ?? null;
  }
}
