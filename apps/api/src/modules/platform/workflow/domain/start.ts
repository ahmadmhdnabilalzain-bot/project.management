import type { Scalar } from './conditions.js';
import type { WorkflowDefinition } from './definition.js';
import { addConstraints, assertExtraConstraints, assertStillApplies } from './extra-constraints.js';
import { WORKFLOW_RULES, WorkflowRuleError, WorkflowUsageError } from './errors.js';
import { entryFor, createCycleSteps, newRun, openNextStage, type Run } from './stage.js';
import {
  type CommercialInput,
  type ActorOfStep,
  type EngineDeps,
  type ExtraConstraint,
  type Mutable,
  type Transition,
  type WorkflowState,
  draft,
} from './state.js';

const MAX_FACTS_BYTES = 4096;
const FACT_KEY = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*){0,2}$/;
const FACT_STRING = /^[A-Za-z0-9_.-]{0,64}$/;

export interface StartInput {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly templateKey: string;
  readonly templateVersion: number;
  readonly submitterId: string;
  readonly submitterOrganisationId: string;
  /** Who performs the submission, when that is not the submitter it is made for. */
  readonly actingId?: string | undefined;
  /** Everyone who submitted the revisions this one follows. */
  readonly priorSubmitterIds?: readonly string[] | undefined;
  /** Who decided which step in the instances this one follows. */
  readonly priorActors?: readonly ActorOfStep[] | undefined;
  readonly factsPublic: Readonly<Record<string, Scalar>>;
  readonly commercial?: CommercialInput | undefined;
  readonly extraConstraints?: readonly ExtraConstraint[] | undefined;
  readonly deemedProvision?: boolean | undefined;
  /** Set for a revision after a closed instance; the caller has already checked it. */
  readonly previousInstanceId?: string | undefined;
}

export interface ResubmitInput {
  readonly templateVersion: number;
  readonly submitterId: string;
  readonly submitterOrganisationId: string;
  /** Who performs the resubmission, when that is not the submitter it is made for. */
  readonly actingId?: string | undefined;
  readonly factsPublic: Readonly<Record<string, Scalar>>;
  readonly commercial?: CommercialInput | undefined;
  readonly extraConstraints?: readonly ExtraConstraint[] | undefined;
  readonly deemedProvision?: boolean | undefined;
  /** People who wrote the record and did not submit it; they join its makers. */
  readonly makerIds?: readonly string[] | undefined;
}

/** `factsPublic` is flags, codes and ordinals, small and without amounts (ADR-0014 D9). A violation is the module's bug, not the user's. */
export function assertFactsShape(facts: Readonly<Record<string, Scalar>>): void {
  if (JSON.stringify(facts).length > MAX_FACTS_BYTES) {
    throw new WorkflowUsageError(`factsPublic is larger than ${String(MAX_FACTS_BYTES)} bytes.`);
  }
  for (const [key, value] of Object.entries(facts)) {
    if (!FACT_KEY.test(key)) {
      throw new WorkflowUsageError(
        `factsPublic key "${key}" is not camelCase with at most three dotted parts.`,
      );
    }
    if (typeof value === 'string' && !FACT_STRING.test(value)) {
      throw new WorkflowUsageError(`factsPublic value of "${key}" is not a short code.`);
    }
    if (typeof value === 'number' && !Number.isSafeInteger(value)) {
      throw new WorkflowUsageError(`factsPublic value of "${key}" is not an integer.`);
    }
  }
}

async function openFirst(run: Run): Promise<void> {
  if (!(await openNextStage(run, 0))) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.noApplicableStep,
      'No step of the workflow template applies to this record.',
    );
  }
}

/** `instance.submitter` names every one of these people, so the list only grows. */
function makers(
  earlier: readonly string[],
  input: Pick<StartInput, 'submitterId' | 'actingId'>,
): string[] {
  return [...new Set([...earlier, input.actingId ?? input.submitterId, input.submitterId])];
}

/** Starts the workflow of a record: cycle 1, the plan from the facts, the first stage open (ADR-0014 D1). */
export async function startWorkflow(
  input: StartInput,
  definition: WorkflowDefinition,
  deps: EngineDeps,
): Promise<Transition> {
  assertFactsShape(input.factsPublic);
  assertExtraConstraints(definition, input.extraConstraints ?? []);
  const state: Mutable<WorkflowState> = {
    id: input.id,
    tenantId: input.tenantId,
    projectId: input.projectId,
    recordType: input.recordType,
    recordId: input.recordId,
    templateKey: input.templateKey,
    templateVersion: input.templateVersion,
    cycle: 1,
    status: 'open',
    closeOutcome: null,
    decisiveOutcome: null,
    closedBy: null,
    closeReasonCode: null,
    submitterId: input.submitterId,
    submitterOrganisationId: input.submitterOrganisationId,
    submitterIds: makers(input.priorSubmitterIds ?? [], input),
    priorActors: [...(input.priorActors ?? [])],
    factsPublic: { ...input.factsPublic },
    plan: {},
    extraConstraints: structuredClone([
      ...(input.extraConstraints ?? []),
    ]) as Mutable<ExtraConstraint>[],
    deemedProvision: input.deemedProvision ?? false,
    steps: [],
    decisions: [],
    timers: [],
    rowVersion: 1,
    previousInstanceId: input.previousInstanceId ?? null,
  };
  const run = newRun(state, definition, deps);
  createCycleSteps(run, input.commercial);
  await openFirst(run);
  return { state, effects: run.effects };
}

/** Opens cycle n+1 after a return, on the template version current now, with new facts and new clocks (ADR-0014 D3). */
export async function resubmitWorkflow(
  current: WorkflowState,
  definition: WorkflowDefinition,
  input: ResubmitInput,
  deps: EngineDeps,
): Promise<Transition> {
  if (current.status !== 'awaiting_resubmission') {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.instanceNotAwaitingResubmission,
      'The workflow is not waiting for a resubmission.',
    );
  }
  assertFactsShape(input.factsPublic);
  assertExtraConstraints(definition, input.extraConstraints ?? []);
  assertStillApplies(definition, current.extraConstraints);
  const state = draft(current);
  state.cycle += 1;
  state.status = 'open';
  state.templateVersion = input.templateVersion;
  state.submitterId = input.submitterId;
  state.submitterOrganisationId = input.submitterOrganisationId;
  state.submitterIds = makers([...current.submitterIds, ...(input.makerIds ?? [])], input);
  state.factsPublic = { ...input.factsPublic };
  state.extraConstraints = addConstraints(
    current.extraConstraints,
    input.extraConstraints ?? [],
  ) as Mutable<ExtraConstraint>[];
  state.deemedProvision = input.deemedProvision ?? false;
  state.rowVersion += 1;
  const run = newRun(state, definition, deps);
  createCycleSteps(run, input.commercial);
  await openFirst(run);
  return { state, effects: run.effects };
}

export { entryFor };
