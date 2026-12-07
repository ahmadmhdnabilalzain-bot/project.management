import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { EventActor } from '../../../platform/events/outbox.js';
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
    await this.effects.apply(tx, { key: input.key, after: state, effects, actor: input.actor });
    if (effects.some((effect) => effect.type === 'closed') && state.closeOutcome !== null) {
      await input.module.onClosed(tx, {
        record: { type: state.recordType, id: state.recordId },
        instanceId: state.id,
        outcome: state.closeOutcome,
        decisiveOutcome: state.decisiveOutcome,
        cycle: state.cycle,
        closedBy: state.closedBy ?? 'user',
      });
    }
    await this.audit.record(tx, {
      actorType: input.actor.type === 'user' ? 'user' : 'system',
      actorId: input.actor.type === 'user' ? input.actor.id : null,
      action: input.action,
      recordType: 'workflow_instance',
      recordId: state.id,
      before: input.before === null ? undefined : summary(input.before),
      after: summary(state),
    });
  }
}
