import { randomUUID } from 'node:crypto';
import { inductionStatusChangedV1 } from '@pm/contracts';
import { addDays, civilDate } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { RecordGrantService } from '../../platform/grants/index.js';
import { refusedAsTrainingError } from './training.errors.js';
import { inductionResults, type inductionSessions } from './training.schema.js';
import type { TrainingCaller } from './training.shared.js';
import { type INDUCTION_RESULTS, RESULT_RECORD_TYPE } from './vocabulary.js';

export interface EntryDependencies {
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly outbox: Pick<Outbox, 'emit'>;
}

export interface Entry {
  readonly session: typeof inductionSessions.$inferSelect;
  readonly workerId: string;
  readonly employerOrgId: string;
  readonly result: (typeof INDUCTION_RESULTS)[number];
  readonly correction?: { readonly correctsId: string; readonly reason: string };
}

/** One entry of a session: the row, its originator grant and the event. Returns its id. */
export async function writeEntry(
  deps: EntryDependencies,
  tx: TenantTransaction,
  caller: TrainingCaller,
  { session, workerId, employerOrgId, result, correction }: Entry,
): Promise<string> {
  const id = randomUUID();
  const { projectId } = session;
  const validTo =
    result === 'passed' ? addDays(civilDate(session.heldOn), session.validForDays) : null;
  // No RETURNING: the row is not readable before its originator grant.
  await refusedAsTrainingError(() =>
    tx.insert(inductionResults).values({
      ...correction,
      id,
      tenantId: caller.tenantId,
      projectId,
      ownerOrgId: caller.orgId,
      sessionId: session.id,
      workerId,
      employerOrgId,
      result,
      validUntil: validTo,
      recordedBy: caller.userId,
    }),
  );
  await deps.grants.grant(tx, caller, {
    recordType: RESULT_RECORD_TYPE,
    recordId: id,
    orgId: caller.orgId,
    grantRole: 'originator',
  });
  await deps.outbox.emit(tx, inductionStatusChangedV1, {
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
  return id;
}
