import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../platform/grants/index.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import type {
  AttendanceRow,
  CreateTalkRequest,
  CreateTopicRequest,
  ListQuery,
  RecordAttendanceRequest,
  Recorded,
  Talk,
  Topic,
} from './training.contract.js';
import { topicsSeenBy } from './topic-visibility.js';
import { refusedAsTrainingError, TrainingError } from './training.errors.js';
import { tbtAttendance, tbtSessions, tbtTopics } from './training.schema.js';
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
import { TALK_RECORD_TYPE, TRAINING_SERIES } from './vocabulary.js';

export interface TalkDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly now?: () => Date;
}

type TalkRow = typeof tbtSessions.$inferSelect;

/** Toolbox talks: the topic library, the sessions and who attended them. */
export class TalkService {
  constructor(private readonly deps: TalkDependencies) {}

  async listTopics(
    caller: TrainingCaller,
    projectId: string,
    { cursor, limit }: ListQuery,
  ): Promise<Page<Topic>> {
    const rows = await this.deps.database.withScope(trainingScope(caller, projectId), (tx) =>
      tx
        .select({
          id: tbtTopics.id,
          title: tbtTopics.title,
          language: tbtTopics.language,
          contentVersion: tbtTopics.contentVersion,
        })
        .from(tbtTopics)
        .where(
          afterCursor(
            tbtTopics.id,
            cursor,
            eq(tbtTopics.tenantId, caller.tenantId),
            topicsSeenBy(caller, projectId),
          ),
        )
        .orderBy(oldestFirst(tbtTopics.id))
        .limit(limit + 1),
    );
    return pageOf(rows as Topic[], limit);
  }

  async createTopicIn(
    tx: TenantTransaction,
    caller: TrainingCaller,
    input: CreateTopicRequest,
  ): Promise<Topic> {
    const id = randomUUID();
    await refusedAsTrainingError(() =>
      tx.insert(tbtTopics).values({
        ...input,
        id,
        tenantId: caller.tenantId,
        ownerOrgId: caller.orgId,
        createdBy: caller.userId,
      }),
    );
    await this.audit(tx, caller, 'tbt.topic_created', 'tbt_topic', id, input);
    return { id, ...input };
  }

  async list(
    caller: TrainingCaller,
    projectId: string,
    { cursor, limit }: ListQuery,
  ): Promise<Page<Talk>> {
    const rows = await this.deps.database.withScope(trainingScope(caller, projectId), (tx) =>
      tx
        .select()
        .from(tbtSessions)
        .where(afterCursor(tbtSessions.id, cursor, ...inProject(tbtSessions, caller, projectId)))
        .orderBy(oldestFirst(tbtSessions.id))
        .limit(limit + 1),
    );
    return pageOf(
      rows.map((row) => talkOf(caller, row)),
      limit,
    );
  }

  async createIn(
    tx: TenantTransaction,
    caller: TrainingCaller,
    projectId: string,
    input: CreateTalkRequest,
  ): Promise<Talk> {
    const [topic] = await tx
      .select({ id: tbtTopics.id })
      .from(tbtTopics)
      .where(
        and(
          eq(tbtTopics.tenantId, caller.tenantId),
          eq(tbtTopics.id, input.topicId),
          eq(tbtTopics.language, input.language),
          topicsSeenBy(caller, projectId),
        ),
      );
    if (topic === undefined) throw new TrainingError('TOPIC_UNKNOWN');
    const presenterUserId = await presenterOf(tx, caller, projectId, input.presenterUserId);
    const { formatted } = await this.deps.numbering.allocateNumber(tx, {
      projectId,
      series: TRAINING_SERIES.talk,
    });
    const [row] = await refusedAsTrainingError(() =>
      tx
        .insert(tbtSessions)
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
    if (row === undefined) throw new Error('An insert returned no talk row.');
    await this.audit(tx, caller, 'tbt.planned', 'tbt_session', row.id, { ref: row.ref });
    return talkOf(caller, row);
  }

  async recordAttendanceIn(
    tx: TenantTransaction,
    caller: TrainingCaller,
    projectId: string,
    sessionId: string,
    { workerIds }: RecordAttendanceRequest,
  ): Promise<Recorded> {
    const talk = await this.lockOwnOpen(tx, caller, projectId, sessionId);
    assertHeld(talk.heldOn, this.deps.now?.() ?? new Date());
    const deployed = await requireDeployed(tx, projectId, talk.heldOn, workerIds);
    for (const workerId of workerIds) {
      const id = randomUUID();
      const employerOrgId = deployed.get(workerId)?.employerOrgId ?? caller.orgId;
      // No RETURNING: the row is not readable before its originator grant.
      await refusedAsTrainingError(() =>
        tx.insert(tbtAttendance).values({
          id,
          tenantId: caller.tenantId,
          projectId,
          ownerOrgId: caller.orgId,
          sessionId,
          workerId,
          employerOrgId,
          recordedBy: caller.userId,
        }),
      );
      await this.deps.grants.grant(tx, caller, {
        recordType: TALK_RECORD_TYPE,
        recordId: id,
        orgId: caller.orgId,
        grantRole: 'originator',
      });
    }
    await tx
      .update(tbtSessions)
      .set({
        attendeeCount: sql`${tbtSessions.attendeeCount} + ${workerIds.length}`,
        rowVersion: sql`${tbtSessions.rowVersion} + 1`,
      })
      .where(eq(tbtSessions.id, sessionId));
    await this.audit(tx, caller, 'tbt.attendance_recorded', 'tbt_session', sessionId, {
      recorded: workerIds.length,
    });
    return { sessionId, recorded: workerIds.length };
  }

  /** Only the rows the caller's organisation is granted: everybody else's are simply not there. */
  async listAttendance(
    caller: TrainingCaller,
    projectId: string,
    sessionId: string,
    { cursor, limit }: ListQuery,
  ): Promise<Page<AttendanceRow>> {
    const rows = await this.deps.database.withScope(trainingScope(caller, projectId), (tx) =>
      tx
        .select({
          id: tbtAttendance.id,
          workerId: tbtAttendance.workerId,
          employerOrgId: tbtAttendance.employerOrgId,
        })
        .from(tbtAttendance)
        .where(
          afterCursor(
            tbtAttendance.id,
            cursor,
            ...inProject(tbtAttendance, caller, projectId),
            eq(tbtAttendance.sessionId, sessionId),
          ),
        )
        .orderBy(oldestFirst(tbtAttendance.id))
        .limit(limit + 1),
    );
    return pageOf(rows, limit);
  }

  async closeIn(
    tx: TenantTransaction,
    caller: TrainingCaller,
    projectId: string,
    sessionId: string,
  ): Promise<Talk> {
    const talk = await this.lockOwnOpen(tx, caller, projectId, sessionId);
    if (talk.attendeeCount === 0) throw new TrainingError('NO_ATTENDEES');
    const closed = { status: 'closed', rowVersion: talk.rowVersion + 1 } as const;
    await tx.update(tbtSessions).set(closed).where(eq(tbtSessions.id, sessionId));
    await this.audit(tx, caller, 'tbt.closed', 'tbt_session', sessionId, { ref: talk.ref });
    return talkOf(caller, { ...talk, ...closed });
  }

  /** Locks the talk, so that closing and recording cannot pass each other. */
  private async lockOwnOpen(
    tx: TenantTransaction,
    caller: TrainingCaller,
    projectId: string,
    sessionId: string,
  ): Promise<TalkRow> {
    const [talk] = await tx
      .select()
      .from(tbtSessions)
      .where(
        and(
          ...inProject(tbtSessions, caller, projectId),
          eq(tbtSessions.id, sessionId),
          eq(tbtSessions.ownerOrgId, caller.orgId),
        ),
      )
      .for('update');
    if (talk === undefined) throw new TrainingError('SESSION_NOT_FOUND');
    if (talk.status === 'closed') throw new TrainingError('TALK_CLOSED');
    return talk;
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

const talkOf = (caller: TrainingCaller, row: TalkRow): Talk => ({
  id: row.id,
  ref: row.ref,
  topicId: row.topicId,
  language: row.language as Talk['language'],
  heldOn: row.heldOn,
  locationNodeId: row.locationNodeId,
  ownerOrgId: row.ownerOrgId,
  presenterUserId: row.presenterUserId,
  status: row.status as Talk['status'],
  peopleCount: countSeenBy(caller, row.ownerOrgId, row.attendeeCount),
});
