import { sha256Hex } from '../../../platform/audit/canonical-json.js';
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { EventActor } from '../../../platform/events/outbox.js';
import { WorkflowUsageError } from './domain/errors.js';
import type { EngineDeps, WorkflowState } from './domain/index.js';
import type { WorkflowEngineOptions } from './commands.js';
import type { TimerScope } from './persistence/instance-repository.js';
import type { ActorContext } from './ports.js';

/** Small helpers of the service layer, kept apart so the service reads as the sequence of steps it is. */

/** What an audit entry hashes: ids and counters only, never facts. */
export function summary(state: WorkflowState): Record<string, unknown> {
  return {
    comments: state.decisions.flatMap(({ id, comment }) =>
      comment === null ? [] : [{ id, sha256: sha256Hex(comment) }],
    ),
    status: state.status,
    cycle: state.cycle,
    rowVersion: state.rowVersion,
    closeOutcome: state.closeOutcome,
    steps: state.steps.map((step) => ({ id: step.id, status: step.status, outcome: step.outcome })),
  };
}

export const userActor = (actor: ActorContext): EventActor => ({ type: 'user', id: actor.userId });

export const timerScope = (actor: ActorContext): TimerScope => ({
  partyOrgId: actor.organisationId,
  participantId: actor.participantId,
});

export async function boundSetting(tx: TenantTransaction, name: string): Promise<string> {
  const result = await tx.execute<{ value: string | null }>(
    sql`select nullif(current_setting(${name}, true), '') as value`,
  );
  const value = result.rows[0]?.value;
  if (value === null || value === undefined) {
    throw new WorkflowUsageError(`The transaction has no ${name}: open it with withScope.`);
  }
  return value;
}

/** The clock of the due query, so that a worker whose own clock is wrong decides nothing by it. */
export async function databaseTime(tx: TenantTransaction): Promise<Date> {
  const result = await tx.execute<{ now: string }>(sql`select now() as now`);
  const now = result.rows[0]?.now;
  if (now === undefined) {
    throw new Error('The database did not tell the time.');
  }
  return new Date(now);
}

export interface TimerRow {
  readonly instanceId: string;
  readonly status: string;
  readonly fireAt: Date;
  readonly scope: TimerScope;
}

export async function readTimer(tx: TenantTransaction, timerId: string): Promise<TimerRow | null> {
  const result = await tx.execute(sql`
    select instance_id, status, fire_at, party_org_id, participant_id
      from workflow_timer_all
     where id = ${timerId}
  `);
  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  return {
    instanceId: row['instance_id'] as string,
    status: row['status'] as string,
    fireAt: new Date(row['fire_at'] as string | Date),
    scope: {
      partyOrgId: row['party_org_id'] as string,
      participantId: row['participant_id'] as string,
    },
  };
}

/** The pure core's injected dependencies for one command, bound to the caller's transaction. */
export async function engineDeps(
  tx: TenantTransaction,
  now: Date,
  options: WorkflowEngineOptions,
  newId: () => string,
): Promise<EngineDeps> {
  const verifier = options.signatures;
  return {
    now,
    calendar: await options.calendars.forTransaction(tx),
    newId,
    resolveCandidates: (step, context) => options.resolver.resolve(tx, step, context),
    ...(verifier === undefined ? {} : { verifySignature: (check) => verifier.verify(tx, check) }),
  };
}
