/** What every variation chain asks of the engine: open a round, recall it, end it, find a step. */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../../contracts/index.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';

export type RoundEngine = Pick<
  WorkflowEngineService,
  'get' | 'submit' | 'resubmit' | 'recall' | 'systemWithdraw'
>;

export const actorOf = ({ principal, participantId }: ContractCaller) => ({
  userId: principal.userId,
  organisationId: principal.orgId,
  participantId,
});

/**
 * The open step the caller may decide, by the people it opened for. A chain whose every step bars
 * the makers of the record says so with `barsMakers`, and no maker is then offered a step.
 */
export async function openStepOf(
  engine: Pick<RoundEngine, 'get'>,
  tx: TenantTransaction,
  { principal }: ContractCaller,
  instanceId: string | null,
  { barsMakers = false } = {},
): Promise<{ stepId: string; rowVersion: number } | null> {
  if (instanceId === null) return null;
  const { state } = await engine.get(tx, instanceId);
  if (barsMakers && state.submitterIds.includes(principal.userId)) return null;
  const step = state.steps.find(
    (one) =>
      one.status === 'open' &&
      one.candidates.some(
        (candidate) =>
          candidate.userId === principal.userId && candidate.organisationId === principal.orgId,
      ),
  );
  return step ? { stepId: step.id, rowVersion: step.rowVersion } : null;
}

export interface RoundRecord {
  readonly record: { readonly type: string; readonly id: string };
  readonly templateKey: string;
  /** The instance of the last round, if there was one. */
  readonly instanceId: string | null;
  /** Publishes the product's chain when the tenant does not hold it yet. */
  readonly ensureChain: () => Promise<void>;
}

/**
 * The first round starts an instance; after a return the same one opens its next cycle, and after
 * a recall a new one follows it. Answers the instance the round runs on.
 */
export async function openRound(
  engine: RoundEngine,
  tx: TenantTransaction,
  { record, templateKey, instanceId, ensureChain }: RoundRecord,
  round: Pick<Parameters<RoundEngine['submit']>[1], 'actor' | 'factsPublic' | 'makerIds'>,
): Promise<string> {
  if (instanceId !== null) {
    const { state } = await engine.get(tx, instanceId);
    if (state.status === 'awaiting_resubmission') {
      await engine.resubmit(tx, { ...round, instanceId: state.id });
      return state.id;
    }
  }
  await ensureChain();
  const snapshot = await engine.submit(tx, {
    ...round,
    record,
    templateKey,
    ...(instanceId === null ? {} : { previousInstanceId: instanceId }),
  });
  return snapshot.state.id;
}

/** The record is given up, so its chain ends with it. */
export async function endRound(
  engine: RoundEngine,
  tx: TenantTransaction,
  instanceId: string | null,
): Promise<void> {
  if (instanceId === null) return;
  const { state } = await engine.get(tx, instanceId);
  if (state.status === 'closed') return;
  await engine.systemWithdraw(tx, { instanceId: state.id, reasonCode: 'cancelled' });
}
