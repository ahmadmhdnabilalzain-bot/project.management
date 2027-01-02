import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import { type EntryDependencies, writeEntry } from './induction-entry.js';
import type {
  Corrected,
  CorrectResultRequest,
  CreateInductionRequest,
  Induction,
  ListQuery,
  Recorded,
  RecordResultsRequest,
  ResultRow,
} from './training.contract.js';
import { refusedAsTrainingError, TrainingError } from './training.errors.js';
import { inductionResults, inductionSessions } from './training.schema.js';
import {
  afterCursor,
  assertHeld,
  countSeenBy,
  inProject,
  oldestFirst,
  type Page,
  pageOf,
  presenterOf,
  requireDeployed,
  type TrainingCaller,
  trainingScope,
} from './training.shared.js';
import { TRAINING_SERIES } from './vocabulary.js';

export interface InductionDependencies extends EntryDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly now?: () => Date;
}

type InductionRow = typeof inductionSessions.$inferSelect;

/** Inductions: the sessions and what each worker got. The state is written by the consumer. */
export class InductionService {
  constructor(private readonly deps: InductionDependencies) {}

  async list(
    caller: TrainingCaller,
    projectId: string,
    { cursor, limit }: ListQuery,
  ): Promise<Page<Induction>> {
    const rows = await this.deps.database.withScope(trainingScope(caller, projectId), (tx) =>
      tx
        .select()
        .from(inductionSessions)
        .where(
          afterCursor(
            inductionSessions.id,
            cursor,
            ...inProject(inductionSessions, caller, projectId),
          ),
        )
        .orderBy(oldestFirst(inductionSessions.id))
        .limit(limit + 1),
    );
    return pageOf(
      rows.map((row) => inductionOf(caller, row)),
      limit,
    );
  }

  async createIn(
    tx: TenantTransaction,
    caller: TrainingCaller,
    projectId: string,
    input: CreateInductionRequest,
  ): Promise<Induction> {
    const presenterUserId = await presenterOf(tx, caller, projectId, input.presenterUserId);
    const { formatted } = await this.deps.numbering.allocateNumber(tx, {
      projectId,
      series: TRAINING_SERIES.induction,
    });
    const [row] = await refusedAsTrainingError(() =>
      tx
        .insert(inductionSessions)
        .values({
          ...input,
          id: randomUUID(),
          tenantId: caller.tenantId,
          projectId,
          ownerOrgId: caller.orgId,
          presenterUserId,
          ref: formatted,
        })
        .returning(),
    );
    if (row === undefined) throw new Error('An insert returned no induction row.');
    await this.audit(tx, caller, 'induction.planned', 'induction_session', row.id, {
      ref: row.ref,
    });
    return inductionOf(caller, row);
  }

  async recordResultsIn(
    tx: TenantTransaction,
    caller: TrainingCaller,
    projectId: string,
    sessionId: string,
    { results }: RecordResultsRequest,
  ): Promise<Recorded> {
    const session = await this.lockOwnOpen(tx, caller, projectId, sessionId);
    assertHeld(session.heldOn, this.deps.now?.() ?? new Date());
    const deployed = await requireDeployed(
      tx,
      projectId,
      session.heldOn,
      results.map((row) => row.workerId),
    );
    for (const { workerId, result } of results) {
      const employerOrgId = deployed.get(workerId)?.employerOrgId ?? caller.orgId;
      await writeEntry(this.deps, tx, caller, { session, workerId, employerOrgId, result });
    }
    await tx
      .update(inductionSessions)
      .set({
        resultCount: sql`${inductionSessions.resultCount} + ${results.length}`,
        rowVersion: sql`${inductionSessions.rowVersion} + 1`,
      })
      .where(eq(inductionSessions.id, sessionId));
    await this.audit(tx, caller, 'induction.recorded', 'induction_session', sessionId, {
      recorded: results.length,
    });
    return { sessionId, recorded: results.length };
  }

  /**
   * A wrong entry is replaced by a new one that says why, in a closed session too: nothing that
   * was recorded changes.
   */
  async correctIn(
    tx: TenantTransaction,
    caller: TrainingCaller,
    projectId: string,
    { sessionId, resultId }: { readonly sessionId: string; readonly resultId: string },
    { result, reason }: CorrectResultRequest,
  ): Promise<Corrected> {
    const session = await this.lockOwn(tx, caller, projectId, sessionId);
    const [original] = await tx
      .select({
        workerId: inductionResults.workerId,
        employerOrgId: inductionResults.employerOrgId,
      })
      .from(inductionResults)
      .where(
        and(
          ...inProject(inductionResults, caller, projectId),
          eq(inductionResults.sessionId, sessionId),
          eq(inductionResults.id, resultId),
        ),
      );
    if (original === undefined) throw new TrainingError('RESULT_NOT_FOUND');
    const correction = { correctsId: resultId, reason };
    const id = await writeEntry(this.deps, tx, caller, {
      session,
      ...original,
      result,
      correction,
    });
    await this.audit(tx, caller, 'induction.corrected', 'induction_result', id, {
      correctsId: resultId,
    });
    return { id, correctsId: resultId };
  }

  async closeIn(
    tx: TenantTransaction,
    caller: TrainingCaller,
    projectId: string,
    sessionId: string,
  ): Promise<Induction> {
    const session = await this.lockOwnOpen(tx, caller, projectId, sessionId);
    if (session.resultCount === 0) throw new TrainingError('NO_ATTENDEES');
    const closed = { status: 'closed', rowVersion: session.rowVersion + 1 } as const;
    await tx.update(inductionSessions).set(closed).where(eq(inductionSessions.id, sessionId));
    await this.audit(tx, caller, 'induction.closed', 'induction_session', sessionId, {
      ref: session.ref,
    });
    return inductionOf(caller, { ...session, ...closed });
  }

  async listResults(
    caller: TrainingCaller,
    projectId: string,
    sessionId: string,
    { cursor, limit }: ListQuery,
  ): Promise<Page<ResultRow>> {
    const rows = await this.deps.database.withScope(trainingScope(caller, projectId), (tx) =>
      tx
        .select({
          id: inductionResults.id,
          workerId: inductionResults.workerId,
          employerOrgId: inductionResults.employerOrgId,
          result: inductionResults.result,
          validUntil: inductionResults.validUntil,
          correctsId: inductionResults.correctsId,
          reason: inductionResults.reason,
        })
        .from(inductionResults)
        .where(
          afterCursor(
            inductionResults.id,
            cursor,
            ...inProject(inductionResults, caller, projectId),
            eq(inductionResults.sessionId, sessionId),
          ),
        )
        .orderBy(oldestFirst(inductionResults.id))
        .limit(limit + 1),
    );
    return pageOf(rows as ResultRow[], limit);
  }

  private async lockOwnOpen(
    tx: TenantTransaction,
    caller: TrainingCaller,
    projectId: string,
    sessionId: string,
  ): Promise<InductionRow> {
    const session = await this.lockOwn(tx, caller, projectId, sessionId);
    if (session.status === 'closed') throw new TrainingError('INDUCTION_SESSION_CLOSED');
    return session;
  }

  /** Locks the session, so that closing and recording cannot pass each other. */
  private async lockOwn(
    tx: TenantTransaction,
    caller: TrainingCaller,
    projectId: string,
    sessionId: string,
  ): Promise<InductionRow> {
    const [session] = await tx
      .select()
      .from(inductionSessions)
      .where(
        and(
          ...inProject(inductionSessions, caller, projectId),
          eq(inductionSessions.id, sessionId),
          eq(inductionSessions.ownerOrgId, caller.orgId),
        ),
      )
      .for('update');
    if (session === undefined) throw new TrainingError('SESSION_NOT_FOUND');
    return session;
  }

  private async audit(
    tx: TenantTransaction,
    caller: TrainingCaller,
    action: string,
    recordType: string,
    recordId: string,
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType,
      recordId,
      after,
    });
  }
}

const inductionOf = (caller: TrainingCaller, row: InductionRow): Induction => ({
  id: row.id,
  ref: row.ref,
  language: row.language as Induction['language'],
  contentVersion: row.contentVersion,
  validForDays: row.validForDays,
  heldOn: row.heldOn,
  locationNodeId: row.locationNodeId,
  ownerOrgId: row.ownerOrgId,
  presenterUserId: row.presenterUserId,
  status: row.status as Induction['status'],
  peopleCount: countSeenBy(caller, row.ownerOrgId, row.resultCount),
});
