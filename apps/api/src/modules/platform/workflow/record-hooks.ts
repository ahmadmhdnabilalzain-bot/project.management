import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { WorkflowUsageError } from './domain/errors.js';
import { worstOutcome } from './domain/rules.js';
import type {
  Transition,
  WorkflowDefinition,
  WorkflowEffect,
  WorkflowState,
} from './domain/index.js';
import type { GroupProgress, RecordRef, StepHookContext, WorkflowModulePort } from './ports.js';

export interface RecordHooksInput {
  readonly module: WorkflowModulePort;
  /** The template version the transition ran on; it names the parallel groups. */
  readonly definition: WorkflowDefinition;
  readonly transition: Transition;
}

type StepEffect = Extract<
  WorkflowEffect,
  { type: 'step_decided' | 'step_cancelled' | 'step_opened' | 'step_unassignable' }
>;

/** What ends is told before what starts, so a module revokes a grant before it gives the next one. */
const ENDING = ['step_decided', 'step_cancelled'] as const;
const STARTING = ['step_opened', 'step_unassignable'] as const;

/**
 * Tells the record's module what a transition did (ADR-0014 D1, ER-6): first the steps that ended,
 * then a return or the close, then the steps that began.
 */
export async function runRecordHooks(
  tx: TenantTransaction,
  { module, definition, transition }: RecordHooksInput,
): Promise<void> {
  const { state, effects } = transition;
  const record: RecordRef = { type: state.recordType, id: state.recordId };
  await runStepHooks(tx, module, definition, transition, ENDING);
  for (const effect of effects) {
    if (effect.type === 'returned') {
      await module.onReturned?.(tx, {
        record,
        instanceId: state.id,
        cycle: state.cycle,
        outcome: effect.outcome,
        decisions: decisionsOfCycle(state),
      });
    }
  }
  if (effects.some((effect) => effect.type === 'closed')) {
    await runClosed(tx, module, record, state);
  }
  await runStepHooks(tx, module, definition, transition, STARTING);
}

async function runStepHooks(
  tx: TenantTransaction,
  module: WorkflowModulePort,
  definition: WorkflowDefinition,
  { state, effects }: Transition,
  types: readonly StepEffect['type'][],
): Promise<void> {
  const due = effects.filter((effect): effect is StepEffect =>
    (types as readonly string[]).includes(effect.type),
  );
  for (const effect of due) {
    const context = contextOf(state, definition, effect.stepId);
    switch (effect.type) {
      case 'step_opened':
        await module.onStepOpened?.(tx, context);
        break;
      case 'step_decided':
        await module.onStepDecided?.(tx, context);
        break;
      case 'step_cancelled':
        await module.onStepCancelled?.(tx, context);
        break;
      case 'step_unassignable':
        await module.onUnassignable?.(tx, context);
        break;
    }
  }
}

async function runClosed(
  tx: TenantTransaction,
  module: WorkflowModulePort,
  record: RecordRef,
  state: WorkflowState,
): Promise<void> {
  if (state.closeOutcome === null) {
    throw new Error(`Instance ${state.id} closed without an outcome.`);
  }
  const result = await module.onClosed(tx, {
    record,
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

const decisionsOfCycle = (state: WorkflowState): WorkflowState['decisions'] =>
  state.decisions.filter((decision) => decision.cycle === state.cycle);

function contextOf(
  state: WorkflowState,
  definition: WorkflowDefinition,
  stepId: string,
): StepHookContext {
  const step = state.steps.find((candidate) => candidate.id === stepId);
  if (step === undefined) {
    throw new Error(`Effect names step ${stepId}, which is not in the instance's current cycle.`);
  }
  return {
    record: { type: state.recordType, id: state.recordId },
    instanceId: state.id,
    cycle: state.cycle,
    step,
    decisions: decisionsOfCycle(state),
    group: groupOf(state, definition, step.stageIndex),
  };
}

function groupOf(
  state: WorkflowState,
  definition: WorkflowDefinition,
  stageIndex: number,
): GroupProgress | null {
  const stage = definition.stages[stageIndex];
  if (stage === undefined || !('group' in stage)) {
    return null;
  }
  const steps = state.steps.filter((step) => step.stageIndex === stageIndex);
  const outcomes = steps.flatMap((step) => (step.outcome === null ? [] : [step.outcome]));
  return { key: stage.group.key, steps, result: worstOutcome(outcomes, stage.group) };
}
