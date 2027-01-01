import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { EventActor } from '../../../platform/events/outbox.js';
import type { Transition, WorkflowDefinition, WorkflowState } from './domain/index.js';
import type { EffectApplier } from './effects.js';
import type { LoadedInstance } from './persistence/instance-repository.js';
import type { WorkflowModulePort } from './ports.js';
import { type HookLogger, runRecordHooks } from './record-hooks.js';
import { boundSetting, summary } from './service-support.js';

export interface FinishInput {
  readonly resubmissionDueOn?: string | undefined;
  readonly module: WorkflowModulePort;
  /** The template version the transition ran on. */
  readonly definition: WorkflowDefinition;
  readonly key: LoadedInstance['key'];
  readonly before: WorkflowState | null;
  readonly transition: Transition;
  readonly actor: EventActor;
  readonly action: string;
  /** How long after its due moment the timer behind this transition fired. */
  readonly lateBySeconds?: number | undefined;
  /** What the audit entry hashes besides the summary of the states. */
  readonly detail?: AuditDetail | undefined;
  readonly returnsToAuthor?: true;
}

export interface AuditDetail {
  readonly before: Readonly<Record<string, unknown>>;
  readonly after: Readonly<Record<string, unknown>>;
}

/**
 * Everything that follows a saved transition, in lock order D8 (ADR-0014): work items and events
 * (`EffectApplier`), then the module's hooks (`runRecordHooks`), and the audit
 * entry LAST, so the per-tenant audit chain lock is held for the shortest time and never ahead of
 * another lock.
 */
export class TransitionFinisher {
  constructor(
    private readonly effects: EffectApplier,
    private readonly audit: AuditWriter,
    private readonly logger: HookLogger,
  ) {}

  async finish(tx: TenantTransaction, input: FinishInput): Promise<void> {
    const { state, effects } = input.transition;
    await this.effects.apply(tx, {
      key: input.key,
      after: state,
      before: input.before,
      definition: input.definition,
      effects,
      actor: input.actor,
      lateBySeconds: input.lateBySeconds,
    });
    await runRecordHooks(tx, {
      module: input.module,
      definition: input.definition,
      before: input.before,
      transition: input.transition,
      cause:
        input.actor.type === 'user'
          ? {
              kind: 'person',
              userId: input.actor.id,
              organisationId: await boundSetting(tx, 'app.party_org_id'),
              resubmissionDueOn: input.resubmissionDueOn,
            }
          : { kind: 'system', scopedOrganisationId: await boundSetting(tx, 'app.party_org_id') },
      logger: this.logger,
      ...(input.returnsToAuthor ? { returnsToAuthor: input.returnsToAuthor } : {}),
    });
    await this.audit.record(tx, {
      actorType: input.actor.type === 'user' ? 'user' : 'system',
      actorId: input.actor.type === 'user' ? input.actor.id : null,
      action: input.action,
      recordType: 'workflow_instance',
      recordId: state.id,
      before:
        input.before === null ? undefined : { ...summary(input.before), ...input.detail?.before },
      after: {
        ...summary(state),
        ...input.detail?.after,
        ...(input.lateBySeconds === undefined ? {} : { lateBySeconds: input.lateBySeconds }),
      },
    });
    await this.recordUnassignable(tx, input);
  }

  /** A step nobody may take has an entry of its own (ADR-0014 D2): nothing else announces it. */
  private async recordUnassignable(tx: TenantTransaction, input: FinishInput): Promise<void> {
    const { state, effects } = input.transition;
    for (const effect of effects) {
      if (effect.type !== 'step_unassignable') continue;
      const step = state.steps.find((candidate) => candidate.id === effect.stepId);
      await this.audit.record(tx, {
        actorType: input.actor.type === 'user' ? 'user' : 'system',
        actorId: input.actor.type === 'user' ? input.actor.id : null,
        action: 'workflow.unassignable',
        recordType: 'workflow_instance',
        recordId: state.id,
        after: { stepId: effect.stepId, stepKey: step?.key, cycle: state.cycle },
      });
    }
  }
}
