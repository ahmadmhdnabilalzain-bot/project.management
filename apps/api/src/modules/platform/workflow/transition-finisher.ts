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
            }
          : { kind: 'system', scopedOrganisationId: await boundSetting(tx, 'app.party_org_id') },
      logger: this.logger,
    });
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
