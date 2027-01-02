import { secondFactorResetRequestedV1 } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { EffectFailure } from '../../../platform/events/consumers/effect-failure.js';
import type { ConsumedEvent } from '../../../platform/events/consumers/handler.js';
import { createTableJobStore } from '../../../platform/events/consumers/leased-job-store.js';
import {
  defineOutsideEffectConsumer,
  type OutsideEffectConsumerDefinition,
} from '../../../platform/events/consumers/outside-effect.js';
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
  /** How long the provider is waited for; only a test sets it. */
  readonly providerDeadlineMs?: number;
}

interface Input {
  /** Which delivery this is, of as many as it gets. */
  readonly attempt: number;
  readonly admin: FactorAdmin | null;
  readonly subject: string | null;
}

const permanent = (code: string) => new EffectFailure(code, { retryable: false });

async function reset(
  { admin, subject, attempt }: Input,
  signal: AbortSignal,
  deadlineMs: number,
): Promise<null> {
  if (admin === null) throw permanent('RESET_NOT_CONFIGURED');
  if (subject === null) throw permanent('RESET_PERSON_UNKNOWN');
  try {
    await admin.resetSecondFactor(
      subject,
      AbortSignal.any([signal, AbortSignal.timeout(deadlineMs)]),
    );
    return null;
  } catch (error) {
    // No delivery follows the last one: the row must not be left waiting for ever.
    if (attempt < MAX_DELIVERY_ATTEMPTS || !(error instanceof EffectFailure)) throw error;
    throw permanent(error.code);
  }
}

const resetIdOf = (event: ConsumedEvent) =>
  secondFactorResetRequestedV1.payload.parse(event.payload).reset_id;

/** Does at the identity provider what an administrator asked for. */
export function secondFactorResetConsumer(
  deps: SecondFactorResetDependencies,
): OutsideEffectConsumerDefinition {
  const repository = new SecondFactorResetRepository();

  const prepare = async (tx: TenantTransaction, resetId: string): Promise<Input> => {
    const row = await repository.find(tx, resetId);
    const admin = deps.admin.current();
    const subject =
      row === undefined || admin === null
        ? null
        : await repository.signInSubject(tx, row.userId, admin.issuer);
    const attempt = await repository.countAttempt(tx, resetId);
    return { attempt, admin, subject };
  };

  return defineOutsideEffectConsumer<Input, null>({
    name: SECOND_FACTOR_RESET_CONSUMER,
    module: 'tenancy',
    subscribes: [secondFactorResetRequestedV1.type],
    ordering: 'none',
    maxAttempts: MAX_DELIVERY_ATTEMPTS,
    runAs: { systemCapability: SECOND_FACTOR_RESET_CONSUMER },
    concurrency: 1,
    jobs: createTableJobStore(secondFactorResets),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: resetIdOf,
    prepare: ({ tx, jobId }) => prepare(tx, jobId),
    effect: ({ input, signal }) =>
      reset(input, signal, deps.providerDeadlineMs ?? PROVIDER_DEADLINE_MS),
    record: async ({ tx, jobId }) => {
      const row = await repository.find(tx, jobId);
      if (row === undefined) return;
      await repository.complete(tx, jobId);
      await deps.audit.record(tx, {
        actorType: 'system',
        actorId: null,
        action: 'auth.second_factor_reset.done',
        recordType: 'membership',
        recordId: row.membershipId,
        after: { resetId: jobId, requestedBy: row.requestedBy, userId: row.userId },
      });
    },
  });
}
