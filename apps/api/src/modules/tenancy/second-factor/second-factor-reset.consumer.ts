import { secondFactorRemovedV1, secondFactorResetRequestedV1 } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { EffectFailure } from '../../../platform/events/consumers/effect-failure.js';
import type { ConsumedEvent } from '../../../platform/events/consumers/handler.js';
import {
  createTableJobStore,
  type LeasedJobStore,
} from '../../../platform/events/consumers/leased-job-store.js';
import {
  defineOutsideEffectConsumer,
  type JobContext,
  type OutsideEffectConsumerDefinition,
} from '../../../platform/events/consumers/outside-effect.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { MAX_DELIVERY_ATTEMPTS } from '../../../platform/events/consumers/retry-policy.js';
import type { DeferredFactorAdmin, FactorAdmin } from './factor-admin.js';
import { SecondFactorResetRepository } from './second-factor-reset.repository.js';
import { secondFactorResets } from './second-factor-reset.schema.js';

export const SECOND_FACTOR_RESET_CONSUMER = 'tenancy.second-factor-reset';
const TIMEOUT_MS = 30_000;
const LEASE_MS = 60_000;
/** The provider's own deadline, shorter than the runner's: the failure then reaches `reset`. */
const PROVIDER_DEADLINE_MS = TIMEOUT_MS - 5_000;

export interface SecondFactorResetDependencies {
  readonly admin: Pick<DeferredFactorAdmin, 'current'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  /** For the one note that must outlive the try: written before the provider removes anything. */
  readonly database: ScopedDatabase;
  /** How long the provider is waited for; only a test sets it. */
  readonly providerDeadlineMs?: number;
}

interface Input {
  readonly admin: FactorAdmin | null;
  readonly subject: string | null;
  readonly chooseRemoval: Parameters<FactorAdmin['resetSecondFactor']>[2];
}

const permanent = (code: string) => new EffectFailure(code, { retryable: false });

async function reset(
  { admin, subject, chooseRemoval }: Input,
  signal: AbortSignal,
  deadlineMs: number,
): Promise<void> {
  if (admin === null) throw permanent('RESET_NOT_CONFIGURED');
  if (subject === null) throw permanent('RESET_PERSON_UNKNOWN');
  await admin.resetSecondFactor(
    subject,
    AbortSignal.any([signal, AbortSignal.timeout(deadlineMs)]),
    chooseRemoval,
  );
}

const resetIdOf = (event: ConsumedEvent) =>
  secondFactorResetRequestedV1.payload.parse(event.payload).reset_id;

/** The person is told, whoever asked: a factor that went away unnoticed is a way in. */
async function announceRemoval(
  { outbox }: SecondFactorResetDependencies,
  tx: TenantTransaction,
  resetId: string,
): Promise<void> {
  await outbox.emit(tx, secondFactorRemovedV1, {
    aggregateId: resetId,
    aggregateVersion: 2,
    actor: { type: 'system' },
    payload: { reset_id: resetId },
  });
}

/**
 * The job table, which also keeps what a failed reset had already done. A reset that ends as
 * failed is audited here: `record` runs only for one that succeeded.
 */
function resetJobs(
  deps: SecondFactorResetDependencies,
  repository: SecondFactorResetRepository,
): LeasedJobStore {
  const table = createTableJobStore(secondFactorResets);
  return {
    claim: (tx, lease) => table.claim(tx, lease),
    async finish(tx, lease, end) {
      const isHeld = await table.finish(tx, lease, end);
      if (!isHeld || end.status !== 'failed') return isHeld;
      const row = await repository.find(tx, lease.jobId);
      if (row === undefined) return isHeld;
      await deps.audit.record(tx, {
        actorType: 'system',
        actorId: null,
        // The log keeps a hash of the details, so what matters most is in the action.
        action: row.removalStarted
          ? 'auth.second_factor_reset.failed_after_removal_started'
          : 'auth.second_factor_reset.failed',
        recordType: 'membership',
        recordId: row.membershipId,
        after: {
          resetId: lease.jobId,
          requestedBy: row.requestedBy,
          userId: row.userId,
          failureCode: end.code,
        },
      });
      if (row.removalStarted) await announceRemoval(deps, tx, lease.jobId);
      return isHeld;
    },
  };
}

/** Does at the identity provider what an administrator asked for. */
export function secondFactorResetConsumer(
  deps: SecondFactorResetDependencies,
): OutsideEffectConsumerDefinition {
  const repository = new SecondFactorResetRepository();

  const prepare = async ({ tx, event, jobId: resetId }: JobContext): Promise<Input> => {
    const row = await repository.find(tx, resetId);
    const admin = deps.admin.current();
    const subject =
      row === undefined || admin === null
        ? null
        : await repository.signInSubject(tx, row.userId, admin.issuer);
    const chooseRemoval: Input['chooseRemoval'] = (found) =>
      deps.database.withTenant(event.envelope.tenantId, (own) =>
        repository.chooseRemoval(own, resetId, found),
      );
    return { admin, subject, chooseRemoval };
  };

  const recordDone = async (tx: TenantTransaction, resetId: string): Promise<void> => {
    const row = await repository.find(tx, resetId);
    if (row === undefined) return;
    await repository.complete(tx, resetId);
    await deps.audit.record(tx, {
      actorType: 'system',
      actorId: null,
      action: 'auth.second_factor_reset.done',
      recordType: 'membership',
      recordId: row.membershipId,
      after: { resetId, requestedBy: row.requestedBy, userId: row.userId },
    });
    await announceRemoval(deps, tx, resetId);
  };

  return defineOutsideEffectConsumer<Input, null>({
    name: SECOND_FACTOR_RESET_CONSUMER,
    module: 'tenancy',
    subscribes: [secondFactorResetRequestedV1.type],
    ordering: 'none',
    maxAttempts: MAX_DELIVERY_ATTEMPTS,
    runAs: { systemCapability: SECOND_FACTOR_RESET_CONSUMER },
    concurrency: 1,
    jobs: resetJobs(deps, repository),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: resetIdOf,
    // A row left waiting would refuse every new request for the person.
    onLastAttempt: { failAs: 'RESET_INTERNAL_ERROR' },
    prepare,
    effect: async ({ input, signal }) => {
      await reset(input, signal, deps.providerDeadlineMs ?? PROVIDER_DEADLINE_MS);
      return null;
    },
    record: ({ tx, jobId }) => recordDone(tx, jobId),
  });
}
