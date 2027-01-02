import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { WorkflowUsageError } from './domain/errors.js';
import { worstOutcome } from './domain/rules.js';
import { type HookSite, WORKFLOW_HOOK_FAILED, WorkflowHookError } from './hook-error.js';
import { asRecordHook } from './hook-guard.js';
import type {
  Transition,
  WorkflowDefinition,
  WorkflowEffect,
  WorkflowState,
} from './domain/index.js';
import type {
  GroupProgress,
  HookCause,
  RecordRef,
  StepHookContext,
  WorkflowModulePort,
} from './ports.js';

export interface RecordHooksInput {
  readonly module: WorkflowModulePort;
  /** The template version the transition ran on; it names the parallel groups. */
  readonly definition: WorkflowDefinition;
  /** The state before the transition, or null at a submission. */
  readonly before: WorkflowState | null;
  readonly transition: Transition;
  readonly cause: HookCause;
  readonly logger: HookLogger;
  readonly returnsToAuthor?: true;
}

export interface HookLogger {
  info(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
}

type StepEffect = Extract<
  WorkflowEffect,
  {
    type:
      'step_decided' | 'step_cancelled' | 'step_opened' | 'step_reassigned' | 'step_unassignable';
  }
>;

/** What ends is told before what starts, so a module revokes a grant before it gives the next one. */
const ENDING = ['step_decided', 'step_cancelled'] as const;
const STARTING = ['step_opened', 'step_reassigned', 'step_unassignable'] as const;

/**
 * Tells the record's module what a transition did (ADR-0014 D1, ER-6): first the steps that ended,
 * then a return or the close, then the steps that began.
 */
export async function runRecordHooks(
  tx: TenantTransaction,
  input: RecordHooksInput,
): Promise<void> {
  const { module, transition } = input;
  const { state, effects } = transition;
  const record: RecordRef = { type: state.recordType, id: state.recordId };
  await runStepHooks(tx, input, ENDING);
  for (const effect of effects) {
    if (effect.type === 'returned') {
      await guarded(input, 'onReturned', null, async () => {
        await module.onReturned?.(tx, {
          record,
          instanceId: state.id,
          cycle: state.cycle,
          outcome: effect.outcome,
          decisions: decisionsOfCycle(state),
        });
      });
    }
  }
  if (effects.some((effect) => effect.type === 'closed')) {
    await runClosed(tx, input, record);
  }
  await runStepHooks(tx, input, STARTING);
}

/**
 * Runs one hook. A throw is logged once, with identifiers only, and rolls the transition back. A
 * module's refusal of the request is expected, so it is information; anything else is our fault.
 */
async function guarded(
  { transition: { state }, logger }: RecordHooksInput,
  hook: string,
  stepId: string | null,
  run: () => Promise<void>,
): Promise<void> {
  try {
    await asRecordHook(run);
  } catch (error) {
    const site: HookSite = {
      hook,
      recordType: state.recordType,
      recordId: state.recordId,
      instanceId: state.id,
      stepId,
    };
    // Names and codes only: the message of a module's error may hold data.
    const failure = error instanceof Error ? (error as Error & { code?: unknown }) : null;
    const fields = {
      code: WORKFLOW_HOOK_FAILED,
      ...site,
      causeName: failure?.name,
      causeCode: failure?.code,
    };
    if (error instanceof DomainError && error.status < 500) {
      logger.info(fields, 'A record hook refused');
    } else {
      logger.error(fields, 'A record hook failed');
    }
    throw new WorkflowHookError(site, error);
  }
}

const HOOK_OF_EFFECT = {
  step_opened: 'onStepOpened',
  // The people changed, so the module shows the record to the step's company again.
  step_reassigned: 'onStepOpened',
  step_decided: 'onStepDecided',
  step_cancelled: 'onStepCancelled',
  step_unassignable: 'onUnassignable',
} as const;

async function runStepHooks(
  tx: TenantTransaction,
  input: RecordHooksInput,
  types: readonly StepEffect['type'][],
): Promise<void> {
  const { module, transition } = input;
  const due = transition.effects.filter((effect): effect is StepEffect =>
    (types as readonly string[]).includes(effect.type),
  );
  for (const effect of due) {
    const hook = HOOK_OF_EFFECT[effect.type];
    const context = contextOf(input, effect.stepId);
    await guarded(input, hook, effect.stepId, async () => {
      if (hook === 'onStepCancelled') {
        const before = input.before?.steps.find((step) => step.id === effect.stepId);
        await module.onStepCancelled?.(tx, {
          ...context,
          // An unassignable step never opened, so nothing was granted for it.
          opened: before?.status !== 'unassignable',
        });
      } else {
        await module[hook]?.(tx, context);
      }
    });
  }
}

async function runClosed(
  tx: TenantTransaction,
  input: RecordHooksInput,
  record: RecordRef,
): Promise<void> {
  const { state } = input.transition;
  const { closeOutcome } = state;
  if (closeOutcome === null) {
    throw new Error(`Instance ${state.id} closed without an outcome.`);
  }
  let followOn: unknown;
  await guarded(input, 'onClosed', null, async () => {
    const result = await input.module.onClosed(tx, {
      record,
      instanceId: state.id,
      outcome: closeOutcome,
      decisiveOutcome: state.decisiveOutcome,
      cycle: state.cycle,
      closedBy: state.closedBy ?? 'user',
      ...(input.returnsToAuthor ? { returnsToAuthor: input.returnsToAuthor } : {}),
    });
    followOn = result?.followOn;
  });
  // The engine's own refusal, not a failure of the hook.
  if (followOn !== undefined) {
    throw new WorkflowUsageError(
      'onClosed returned a followOn (ER-10), which the engine does not start yet (slice 2).',
    );
  }
}

const decisionsOfCycle = (state: WorkflowState): WorkflowState['decisions'] =>
  state.decisions.filter((decision) => decision.cycle === state.cycle);

function contextOf(
  { transition: { state }, definition, cause }: RecordHooksInput,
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
    cause,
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
