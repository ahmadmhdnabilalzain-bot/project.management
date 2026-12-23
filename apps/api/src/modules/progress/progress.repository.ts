import { and, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  locationNodes,
  participants,
  progressEntry,
  progressLeafCurrent,
  progressMethodStep,
  progressVerification,
  type ProgressMethod,
  wbsNodes,
  wbsProgressConfig,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { PartyTypeId } from '../../platform/database/schema/tenancy-enums.js';

export type ParticipationAccess = 'write' | 'read' | 'none';

export interface LeafConfig {
  readonly method: ProgressMethod;
  readonly uom: string | null;
  readonly totalQuantityMilli: number | null;
  readonly isSequential: boolean;
  readonly lbsNodeId: string | null;
  readonly discipline: string | null;
  readonly responsibleOrgId: string | null;
}

export interface ProgressNode {
  readonly id: string;
  readonly hasChildren: boolean;
  readonly locationPath: string | null;
  readonly config: LeafConfig | null;
}

export type EntryRow = typeof progressEntry.$inferSelect;
export type LeafCurrentRow = typeof progressLeafCurrent.$inferSelect;
export type NewEntry = typeof progressEntry.$inferInsert;
export type NewVerification = typeof progressVerification.$inferInsert;

const MAIN_CONTRACTOR: PartyTypeId = 'main_contractor';

/**
 * Storage of the progress commands. Every method runs inside the caller's `withScope`
 * transaction, so row-level security bounds it to one tenant and project.
 */
export class ProgressRepository {
  /** What the organisation's participation allows (RULINGS §15: active writes, suspended reads). */
  async participation(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<ParticipationAccess> {
    const rows = await tx
      .select({ status: participants.status })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, organisationId),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      );
    if (rows.some((row) => row.status === 'active')) return 'write';
    return rows.some((row) => row.status === 'suspended') ? 'read' : 'none';
  }

  /**
   * The companies that are the project's main contractor; the programme is theirs. A suspended one
   * still is: it reads its records and writes nothing (RULINGS §15).
   */
  async mainContractors(tx: TenantTransaction, projectId: string): Promise<readonly string[]> {
    const rows = await tx
      .select({ organisationId: participants.organisationId })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.partyType, MAIN_CONTRACTOR),
          eq(participants.accessMode, 'user'),
          inArray(participants.status, ['active', 'suspended']),
          isNull(participants.deletedAt),
        ),
      );
    return rows.map((row) => row.organisationId);
  }

  /**
   * The record-only organisations `actorOrgId` acts for: those not removed from the project, while
   * it is the active main contractor (RULINGS §14). The one statement of this rule, for reads and
   * writes alike.
   */
  async recordOnlyOversight(
    tx: TenantTransaction,
    projectId: string,
    actorOrgId: string,
  ): Promise<ReadonlySet<string>> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        accessMode: participants.accessMode,
        partyType: participants.partyType,
        status: participants.status,
      })
      .from(participants)
      .where(and(eq(participants.projectId, projectId), isNull(participants.deletedAt)));
    const isContractor = rows.some(
      (row) =>
        row.organisationId === actorOrgId &&
        row.partyType === MAIN_CONTRACTOR &&
        row.status === 'active',
    );
    if (!isContractor) return new Set();
    return new Set(
      rows
        .filter((row) => row.accessMode === 'record_only' && row.status !== 'removed')
        .map((row) => row.organisationId),
    );
  }

  /** A live WBS node of the project with its configuration and location, or null. */
  async findNode(
    tx: TenantTransaction,
    projectId: string,
    wbsNodeId: string,
  ): Promise<ProgressNode | null> {
    const [row] = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .where(
        and(
          eq(wbsNodes.projectId, projectId),
          eq(wbsNodes.id, wbsNodeId),
          isNull(wbsNodes.deletedAt),
        ),
      );
    if (row === undefined) return null;
    const [child] = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .where(and(eq(wbsNodes.parentId, wbsNodeId), isNull(wbsNodes.deletedAt)))
      .limit(1);
    const [config] = await tx
      .select({
        config: wbsProgressConfig,
        locationPath: locationNodes.path,
      })
      .from(wbsProgressConfig)
      .leftJoin(
        locationNodes,
        and(
          eq(locationNodes.id, wbsProgressConfig.lbsNodeId),
          eq(locationNodes.projectId, projectId),
        ),
      )
      .where(eq(wbsProgressConfig.wbsNodeId, wbsNodeId));
    return {
      id: row.id,
      hasChildren: child !== undefined,
      locationPath: config?.locationPath ?? null,
      config:
        config === undefined
          ? null
          : {
              method: config.config.progressMethod as ProgressMethod,
              uom: config.config.uom,
              totalQuantityMilli: config.config.totalQuantityMilli,
              isSequential: config.config.isSequential,
              lbsNodeId: config.config.lbsNodeId,
              discipline: config.config.discipline,
              responsibleOrgId: config.config.responsibleOrgId,
            },
    };
  }

  /** Serialises the commands of one leaf until the transaction ends. */
  async lockLeaf(tx: TenantTransaction, wbsNodeId: string): Promise<void> {
    await tx.execute(sql`select 1 from wbs_nodes where id = ${wbsNodeId} for update`);
  }

  async steps(
    tx: TenantTransaction,
    wbsNodeId: string,
  ): Promise<{ readonly ordinal: number; readonly weightBp: number }[]> {
    return tx
      .select({ ordinal: progressMethodStep.ordinal, weightBp: progressMethodStep.weightBp })
      .from(progressMethodStep)
      .where(eq(progressMethodStep.wbsNodeId, wbsNodeId))
      .orderBy(progressMethodStep.ordinal);
  }

  async findEntry(
    tx: TenantTransaction,
    projectId: string,
    entryId: string,
  ): Promise<EntryRow | null> {
    const [row] = await tx
      .select()
      .from(progressEntry)
      .where(and(eq(progressEntry.projectId, projectId), eq(progressEntry.id, entryId)));
    return row ?? null;
  }

  /** Did the claimant correct this leaf after entry `entrySeq`? That claim is then replaced. */
  async correctedSince(
    tx: TenantTransaction,
    wbsNodeId: string,
    entrySeq: number,
  ): Promise<boolean> {
    const [row] = await tx
      .select({ id: progressEntry.id })
      .from(progressEntry)
      .where(
        and(
          eq(progressEntry.wbsNodeId, wbsNodeId),
          gt(progressEntry.entrySeq, entrySeq),
          isNotNull(progressEntry.correctionReason),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async current(tx: TenantTransaction, wbsNodeId: string): Promise<LeafCurrentRow | null> {
    const [row] = await tx
      .select()
      .from(progressLeafCurrent)
      .where(eq(progressLeafCurrent.wbsNodeId, wbsNodeId));
    return row ?? null;
  }

  async insertEntry(tx: TenantTransaction, entry: NewEntry): Promise<EntryRow> {
    const [row] = await tx.insert(progressEntry).values(entry).returning();
    if (row === undefined) throw new Error('A progress entry insert returned no row.');
    return row;
  }

  async insertVerification(tx: TenantTransaction, verification: NewVerification): Promise<void> {
    await tx.insert(progressVerification).values(verification);
  }

  async markStarted(tx: TenantTransaction, wbsNodeId: string, date: string): Promise<void> {
    await tx
      .update(wbsProgressConfig)
      .set({
        actualStart: date,
        rowVersion: sql`${wbsProgressConfig.rowVersion} + 1`,
      })
      .where(
        and(eq(wbsProgressConfig.wbsNodeId, wbsNodeId), isNull(wbsProgressConfig.actualStart)),
      );
  }

  /** Inserts or replaces the derived row of a leaf; the caller holds the leaf's lock. */
  async saveCurrent(tx: TenantTransaction, row: LeafCurrentRow): Promise<void> {
    // The key columns are not writable by the runtime role (migration M04-2a).
    const { tenantId: _tenant, projectId: _project, wbsNodeId: _node, ...values } = row;
    await tx
      .insert(progressLeafCurrent)
      .values(row)
      .onConflictDoUpdate({
        target: [progressLeafCurrent.tenantId, progressLeafCurrent.wbsNodeId],
        set: values,
      });
  }
}
