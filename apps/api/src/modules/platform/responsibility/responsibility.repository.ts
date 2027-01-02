import type { PartyType } from '@pm/contracts';
import { and, asc, eq, gt, inArray, isNull, or, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import {
  locationNodes,
  participants,
  responsibilityRows,
  trades,
  wbsNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  ResponsibilityKind,
  ResponsibilityRow,
  ResponsibilityStatus,
} from './responsibility.model.js';
import type { RankedRow } from './responsibility.ranking.js';

export type NewRow = typeof responsibilityRows.$inferInsert;
export type RowChange = Partial<
  Pick<NewRow, 'responsibleParticipantId' | 'note' | 'status' | 'retiredReason'>
> &
  Pick<NewRow, 'updatedBy' | 'updatedAt'>;

export interface RowFilter {
  readonly kind?: ResponsibilityKind | undefined;
  readonly tradeId?: string | undefined;
  readonly wbsNodeId?: string | undefined;
  readonly lbsNodeId?: string | undefined;
  readonly participantId?: string | undefined;
  readonly status?: ResponsibilityStatus | undefined;
  readonly after?: { readonly createdAt: Date; readonly id: string } | undefined;
  readonly limit: number;
}

/** A participation of one company on the project. */
export interface Appointment {
  readonly partyType: PartyType;
  readonly status: string;
  readonly accessMode: string;
}

const LIVE_STATUSES = ['active', 'suspended'];

const columns = {
  id: responsibilityRows.id,
  projectId: responsibilityRows.projectId,
  kind: responsibilityRows.kind,
  tradeId: responsibilityRows.tradeId,
  wbsNodeId: responsibilityRows.wbsNodeId,
  lbsNodeId: responsibilityRows.lbsNodeId,
  responsibleParticipantId: responsibilityRows.responsibleParticipantId,
  responsibleOrgId: participants.organisationId,
  note: responsibilityRows.note,
  status: responsibilityRows.status,
  retiredReason: responsibilityRows.retiredReason,
  createdAt: responsibilityRows.createdAt,
  updatedAt: responsibilityRows.updatedAt,
  rowVersion: responsibilityRows.rowVersion,
};

/**
 * The only code that reads or writes `responsibility_rows`. Every read for a caller takes
 * `onlyOrgId`: `null` for the parties that oversee the project, else the caller's own company.
 */
export class ResponsibilityRepository {
  async appointments(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<readonly Appointment[]> {
    const rows = await tx
      .select({
        partyType: participants.partyType,
        status: participants.status,
        accessMode: participants.accessMode,
      })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, organisationId),
          inArray(participants.status, LIVE_STATUSES),
          isNull(participants.deletedAt),
        ),
      );
    return rows as Appointment[];
  }

  async list(
    tx: TenantTransaction,
    projectId: string,
    onlyOrgId: string | null,
    filter: RowFilter,
  ): Promise<readonly ResponsibilityRow[]> {
    const { after } = filter;
    const eqIf = (column: AnyPgColumn, value: string | undefined): SQL | undefined =>
      value === undefined ? undefined : eq(column, value);
    return this.select(
      tx,
      and(
        this.within(projectId, onlyOrgId),
        eqIf(responsibilityRows.kind, filter.kind),
        eqIf(responsibilityRows.tradeId, filter.tradeId),
        eqIf(responsibilityRows.wbsNodeId, filter.wbsNodeId),
        eqIf(responsibilityRows.lbsNodeId, filter.lbsNodeId),
        eqIf(responsibilityRows.responsibleParticipantId, filter.participantId),
        eqIf(responsibilityRows.status, filter.status),
        after === undefined
          ? undefined
          : or(
              gt(responsibilityRows.createdAt, after.createdAt),
              and(
                eq(responsibilityRows.createdAt, after.createdAt),
                gt(responsibilityRows.id, after.id),
              ),
            ),
      ),
      filter.limit + 1,
    );
  }

  async findById(
    tx: TenantTransaction,
    projectId: string,
    onlyOrgId: string | null,
    id: string,
  ): Promise<ResponsibilityRow | null> {
    const rows = await this.select(
      tx,
      and(this.within(projectId, onlyOrgId), eq(responsibilityRows.id, id)),
      1,
    );
    return rows[0] ?? null;
  }

  /**
   * The active rows of one kind that still point at live places and at a company active on the
   * project: a suspended or removed company is never routed to (rows are not yet retired, RM3).
   */
  async candidates(
    tx: TenantTransaction,
    projectId: string,
    kind: ResponsibilityKind,
  ): Promise<readonly RankedRow[]> {
    const rows = await tx
      .select({
        ...columns,
        wbsPath: wbsNodes.path,
        wbsGone: wbsNodes.deletedAt,
        lbsPath: locationNodes.path,
        lbsGone: locationNodes.deletedAt,
      })
      .from(responsibilityRows)
      .innerJoin(participants, eq(participants.id, responsibilityRows.responsibleParticipantId))
      .leftJoin(wbsNodes, eq(wbsNodes.id, responsibilityRows.wbsNodeId))
      .leftJoin(locationNodes, eq(locationNodes.id, responsibilityRows.lbsNodeId))
      .where(
        and(
          this.within(projectId, null),
          eq(responsibilityRows.kind, kind),
          eq(responsibilityRows.status, 'active'),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(asc(responsibilityRows.createdAt), asc(responsibilityRows.id));
    return rows
      .filter((row) => row.wbsGone === null && row.lbsGone === null)
      .map(({ wbsGone: _wbs, lbsGone: _lbs, ...row }) => row as RankedRow);
  }

  async insert(tx: TenantTransaction, row: NewRow): Promise<string> {
    const rows = await tx
      .insert(responsibilityRows)
      .values(row)
      .returning({ id: responsibilityRows.id });
    const inserted = rows[0];
    if (inserted === undefined) throw new Error('The responsibility insert returned no row.');
    return inserted.id;
  }

  /** `409 STALE_VERSION` when another change got there first. */
  async update(
    tx: TenantTransaction,
    id: string,
    expectedRowVersion: number,
    change: RowChange,
  ): Promise<void> {
    const updated = await tx
      .update(responsibilityRows)
      .set(change)
      .where(
        and(eq(responsibilityRows.id, id), eq(responsibilityRows.rowVersion, expectedRowVersion)),
      )
      .returning({ id: responsibilityRows.id });
    if (updated.length > 0) return;
    const [current] = await tx
      .select({ rowVersion: responsibilityRows.rowVersion })
      .from(responsibilityRows)
      .where(eq(responsibilityRows.id, id));
    throw new StaleVersionError(expectedRowVersion, current?.rowVersion ?? expectedRowVersion);
  }

  /** Whether the company of this appointment can be named: live and active on the project. */
  async isActiveParticipant(
    tx: TenantTransaction,
    projectId: string,
    participantId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.id, participantId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.length > 0;
  }

  async isActiveTrade(tx: TenantTransaction, tradeId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: trades.id })
      .from(trades)
      .where(and(eq(trades.id, tradeId), eq(trades.status, 'active')));
    return rows.length > 0;
  }

  /** The path of a live work breakdown node, and its kind. */
  async wbsNode(
    tx: TenantTransaction,
    projectId: string,
    id: string,
  ): Promise<{ readonly path: string; readonly nodeType: string } | null> {
    const rows = await tx
      .select({ path: wbsNodes.path, nodeType: wbsNodes.nodeType })
      .from(wbsNodes)
      .where(
        and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.id, id), isNull(wbsNodes.deletedAt)),
      );
    return rows[0] ?? null;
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

  private within(projectId: string, onlyOrgId: string | null): SQL | undefined {
    return and(
      eq(responsibilityRows.projectId, projectId),
      isNull(responsibilityRows.deletedAt),
      onlyOrgId === null ? undefined : eq(participants.organisationId, onlyOrgId),
    );
  }

  private async select(
    tx: TenantTransaction,
    condition: SQL | undefined,
    limit: number,
  ): Promise<ResponsibilityRow[]> {
    const rows = await tx
      .select(columns)
      .from(responsibilityRows)
      .innerJoin(participants, eq(participants.id, responsibilityRows.responsibleParticipantId))
      .where(condition)
      .orderBy(asc(responsibilityRows.createdAt), asc(responsibilityRows.id))
      .limit(limit);
    return rows as ResponsibilityRow[];
  }
}
