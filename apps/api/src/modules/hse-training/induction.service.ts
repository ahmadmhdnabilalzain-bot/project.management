import { randomUUID } from 'node:crypto';
import { inductionStatusChangedV1 } from '@pm/contracts';
import { and, eq, sql } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { addDays, civilDate } from '../../platform/calendar/civil-date.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { RecordGrantService } from '../../platform/grants/index.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import type {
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
import { RESULT_RECORD_TYPE, TRAINING_SERIES } from './vocabulary.js';

export interface InductionDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly outbox: Pick<Outbox, 'emit'>;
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
    const session = await this.lockOwn(tx, caller, projectId, sessionId);
    assertHeld(session.heldOn, this.deps.now?.() ?? new Date());
    const deployed = await requireDeployed(
      tx,
      projectId,
      session.heldOn,
      results.map((row) => row.workerId),
    );
    const validUntil = addDays(civilDate(session.heldOn), session.validForDays);
    for (const { workerId, result } of results) {
      const id = randomUUID();
      const employerOrgId = deployed.get(workerId)?.employerOrgId ?? caller.orgId;
      const validTo = result === 'passed' ? validUntil : null;
      // No RETURNING: the row is not readable before its originator grant.
      await refusedAsTrainingError(() =>
        tx.insert(inductionResults).values({
          id,
          tenantId: caller.tenantId,
          projectId,
          ownerOrgId: caller.orgId,
          sessionId,
          workerId,
          employerOrgId,
          result,
          validUntil: validTo,
          recordedBy: caller.userId,
        }),
      );
      await this.deps.grants.grant(tx, caller, {
        recordType: RESULT_RECORD_TYPE,
        recordId: id,
        orgId: caller.orgId,
        grantRole: 'originator',
      });
      await this.deps.outbox.emit(tx, inductionStatusChangedV1, {
        aggregateId: id,
        aggregateVersion: 1,
        projectId,
        actor: { type: 'user', id: caller.userId },
        payload: {
          worker_id: workerId,
          holder_org_id: caller.orgId,
          employer_org_id: employerOrgId,
          status: result,
          valid_to: validTo,
        },
      });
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
  peopleCount: countSeenBy(caller, row.ownerOrgId, row.resultCount),
});
