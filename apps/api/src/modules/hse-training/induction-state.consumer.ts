import { randomUUID } from 'node:crypto';
import { inductionStatusChangedV1 } from '@pm/contracts';
import { and, desc, eq, inArray, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import { inboxJobStore, markHandled } from '../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../platform/events/consumers/outside-effect.js';
import type { RecordGrantService } from '../../platform/grants/index.js';
import { inductionResults, inductionSessions, personInductionStates } from './training.schema.js';
import { trainingScope } from './training.shared.js';
import { STATE_RECORD_TYPE } from './vocabulary.js';

export const INDUCTION_STATE_CONSUMER = 'hse-training.induction-state';

const TIMEOUT_MS = 30_000;
const LEASE_MARGIN_MS = 60_000;

export interface InductionStateDependencies {
  readonly database: ScopedDatabase;
  readonly grants: Pick<RecordGrantService, 'grant'>;
}

interface Input {
  readonly tenantId: string;
  readonly projectId: string;
  readonly holderOrgId: string;
  readonly employerOrgId: string;
  readonly workerId: string;
}

/**
 * Keeps `person_induction_state`, and is its only writer. The state is recomputed from the
 * holder's results, never from the event's values, so any order and any redelivery end the same.
 *
 * It runs in a transaction scoped to the company that holds the worker, the only one that may
 * write the row. That is why it is an outside-effect consumer: the delivery's own transaction has
 * no party.
 */
export function inductionStateConsumer(deps: InductionStateDependencies): ConsumerDefinition {
  return defineOutsideEffectConsumer<Input, undefined>({
    name: INDUCTION_STATE_CONSUMER,
    module: 'hse-training',
    subscribes: [inductionStatusChangedV1.type],
    projectBound: [inductionStatusChangedV1.type],
    ordering: 'none',
    runAs: { systemCapability: INDUCTION_STATE_CONSUMER },
    jobs: inboxJobStore(INDUCTION_STATE_CONSUMER),
    jobId: (event) => event.envelope.eventId,
    timeoutMs: TIMEOUT_MS,
    leaseMs: TIMEOUT_MS + LEASE_MARGIN_MS,
    prepare: ({ event }) => {
      const { tenantId, projectId } = event.envelope;
      if (projectId === null) throw new Error('A project-bound event always names its project.');
      const payload = inductionStatusChangedV1.payload.parse(event.payload);
      return Promise.resolve({
        tenantId,
        projectId,
        holderOrgId: payload.holder_org_id,
        employerOrgId: payload.employer_org_id,
        workerId: payload.worker_id,
      });
    },
    effect: async ({ input }) => {
      const { tenantId, projectId, holderOrgId } = input;
      const scope = trainingScope({ tenantId, orgId: holderOrgId }, projectId);
      await deps.database.withScope(scope, (tx) => refreshState(deps, tx, input));
      return undefined;
    },
    record: ({ tx, event }) => markHandled(tx, INDUCTION_STATE_CONSUMER, event.envelope),
  });
}

export async function refreshState(
  deps: Pick<InductionStateDependencies, 'grants'>,
  tx: TenantTransaction,
  { tenantId, projectId, holderOrgId, employerOrgId, workerId }: Input,
  now: Date = new Date(),
): Promise<void> {
  // Two results of one worker are applied one after the other.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${STATE_RECORD_TYPE}:${projectId}:${workerId}`}, 0))`,
  );
  const validUntil = await latestValidUntil(tx, { projectId, holderOrgId, workerId });
  const ok = validUntil !== null && validUntil >= dubaiDateOf(now);
  const updated = await tx
    .update(personInductionStates)
    .set({
      ok,
      validUntil,
      employerOrgId,
      computedAt: now,
      rowVersion: sql`${personInductionStates.rowVersion} + 1`,
    })
    .where(
      and(
        eq(personInductionStates.projectId, projectId),
        eq(personInductionStates.workerId, workerId),
        eq(personInductionStates.ownerOrgId, holderOrgId),
      ),
    )
    .returning({ id: personInductionStates.id });
  if (updated.length > 0) return;
  const id = randomUUID();
  // No RETURNING: the row is not readable before its originator grant.
  await tx.insert(personInductionStates).values({
    id,
    tenantId,
    projectId,
    ownerOrgId: holderOrgId,
    workerId,
    employerOrgId,
    ok,
    validUntil,
    computedAt: now,
  });
  await deps.grants.grant(tx, 'system', {
    recordType: STATE_RECORD_TYPE,
    recordId: id,
    orgId: holderOrgId,
    grantRole: 'originator',
  });
}

/**
 * What the holder's latest pass or fail says: a later fail ends an earlier pass. "Latest" is by the
 * day of the session, then by when the session was planned, then by entry. A corrected entry no
 * longer counts, whatever replaced it, and a correction never outweighs a later session.
 */
async function latestValidUntil(
  tx: TenantTransaction,
  { projectId, holderOrgId, workerId }: Pick<Input, 'projectId' | 'holderOrgId' | 'workerId'>,
): Promise<string | null> {
  // Left out before passes and fails are picked: a pass corrected to "attended" must not stay.
  const correction = alias(inductionResults, 'correction');
  const [latest] = await tx
    .select({ validUntil: inductionResults.validUntil })
    .from(inductionResults)
    .innerJoin(inductionSessions, eq(inductionSessions.id, inductionResults.sessionId))
    .where(
      and(
        eq(inductionResults.projectId, projectId),
        eq(inductionResults.workerId, workerId),
        eq(inductionResults.ownerOrgId, holderOrgId),
        inArray(inductionResults.result, ['passed', 'failed']),
        notExists(
          tx
            .select({ id: correction.id })
            .from(correction)
            .where(eq(correction.correctsId, inductionResults.id)),
        ),
      ),
    )
    .orderBy(
      desc(inductionSessions.heldOn),
      desc(inductionSessions.createdAt),
      desc(inductionResults.recordedAt),
      desc(inductionResults.id),
    )
    .limit(1);
  return latest?.validUntil ?? null;
}
