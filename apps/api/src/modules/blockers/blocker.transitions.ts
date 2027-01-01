/**
 * What a step of the life cycle writes: the row, its history and the audit record. One writer for
 * the routes of this module and for a decision the approval engine reports.
 */
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { type BlockerStep, changesOf, STEP_RULES } from './blocker.lifecycle.rules.js';
import type { Blocker } from './blocker.model.js';
import type { reassignmentOf } from './blocker.reassignment.js';
import type { BlockerRepository } from './blocker.repository.js';

export interface StepWriterDependencies {
  readonly repository: BlockerRepository;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

export interface StepActor {
  readonly userId: string;
  readonly tenantId: string;
  readonly projectId: string;
}

/** What the person said with the step. */
export interface StepWords {
  readonly note?: string | undefined;
  readonly reason?: string | undefined;
  readonly lang?: 'en' | 'ar' | undefined;
  readonly expectedClearDate?: string | undefined;
}

/** A hand-over: the new holder, and the engine instance that takes the old one's place. */
type Moved = Awaited<ReturnType<typeof reassignmentOf>> & { readonly workflowInstanceId?: string };

export async function writeStep(
  { repository, audit, clock }: StepWriterDependencies,
  tx: TenantTransaction,
  { userId, tenantId, projectId }: StepActor,
  step: BlockerStep,
  blocker: Blocker,
  { note, reason, lang, expectedClearDate }: StepWords,
  moved?: Moved,
): Promise<void> {
  const rule = STEP_RULES[step];
  const at = clock.now();
  const changes = {
    ...changesOf(step, blocker, { userId, at, expectedClearDate, reason }),
    ...moved,
  };
  await repository.change(tx, projectId, blocker, {
    ...changes,
    status: rule.to,
    updatedBy: userId,
    updatedAt: at,
  });
  await repository.recordUpdate(tx, {
    tenantId,
    projectId,
    blockerId: blocker.id,
    kind: rule.kind,
    note: note ?? reason ?? null,
    lang: lang ?? null,
    statusBefore: blocker.status,
    statusAfter: rule.to,
    clearDateBefore: blocker.expectedClearDate,
    clearDateAfter:
      'expectedClearDate' in changes
        ? (changes.expectedClearDate ?? null)
        : blocker.expectedClearDate,
    ...(moved === undefined
      ? {}
      : { blockingOrgBefore: blocker.blockingOrgId, blockingOrgAfter: moved.blockingOrgId }),
    byUserId: userId,
    at,
  });
  await audit.record(tx, {
    actorType: 'user',
    actorId: userId,
    action: `blocker.${rule.kind}`,
    recordType: 'blocker',
    recordId: blocker.id,
    before: {
      status: blocker.status,
      rowVersion: blocker.rowVersion,
      expectedClearDate: blocker.expectedClearDate,
      blockingOrgId: blocker.blockingOrgId,
      proxyOrgId: blocker.proxyOrgId,
      causeClass: blocker.causeClass,
      acknowledgedAt: blocker.acknowledgedAt?.toISOString() ?? null,
    },
    after: {
      status: rule.to,
      ...(step === 'redate' ? { expectedClearDate } : {}),
      ...moved,
    },
  });
}
