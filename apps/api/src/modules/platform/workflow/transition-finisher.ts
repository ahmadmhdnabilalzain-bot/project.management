import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { EventActor } from '../../../platform/events/outbox.js';
import { WorkflowUsageError } from './domain/errors.js';
import type { Transition, WorkflowState } from './domain/index.js';
import type { EffectApplier } from './effects.js';
import type { LoadedInstance } from './persistence/instance-repository.js';
import type { WorkflowModulePort } from './ports.js';
import { summary } from './service-support.js';

export interface FinishInput {
  readonly module: WorkflowModulePort;
  readonly key: LoadedInstance['key'];
  readonly before: WorkflowState | null;
  readonly transition: Transition;
  readonly actor: EventActor;
  readonly action: string;
  /** How long after its due moment the timer behind this transition fired. */
  readonly lateBySeconds?: number | undefined;
}

/**
 * Everything that follows a saved transition, in lock order D8 (ADR-0014): work items and events
 * (`EffectApplier`), then the module's `onClosed` hook when the instance closed, and the audit
 * entry LAST, so the per-tenant audit chain lock is held for the shortest time and never ahead of
 * another lock.
 */
export class TransitionFinisher {
  constructor(
    private readonly effects: EffectApplier,
    private readonly audit: AuditWriter,
  ) {}

  async finish(tx: TenantTransaction, input: FinishInput): Promise<void> {
    const { state, effects } = input.transition;
    await this.effects.apply(tx, {
      key: input.key,
      after: state,
      effects,
      actor: input.actor,
      lateBySeconds: input.lateBySeconds,
    });
    if (effects.some((effect) => effect.type === 'closed') && state.closeOutcome !== null) {
      const result = await input.module.onClosed(tx, {
        record: { type: state.recordType, id: state.recordId },
        instanceId: state.id,
        outcome: state.closeOutcome,
        decisiveOutcome: state.decisiveOutcome,
        cycle: state.cycle,
        closedBy: state.closedBy ?? 'user',
      });
      if (result?.followOn !== undefined) {
        throw new WorkflowUsageError(
          'onClosed returned a followOn (ER-10), which the engine does not start yet (slice 2).',
        );
      }
    }
    await this.audit.record(tx, {
      actorType: input.actor.type === 'user' ? 'user' : 'system',
      actorId: input.actor.type === 'user' ? input.actor.id : null,
      action: input.action,
      recordType: 'workflow_instance',
      recordId: state.id,
      before: input.before === null ? undefined : summary(input.before),
      after:
        input.lateBySeconds === undefined
          ? summary(state)
          : { ...summary(state), lateBySeconds: input.lateBySeconds },
    });
  }
}
