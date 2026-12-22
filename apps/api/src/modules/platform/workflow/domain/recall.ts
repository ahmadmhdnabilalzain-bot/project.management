import { WORKFLOW_SYSTEM_WITHDRAW_REASONS } from '@pm/contracts';
import type { WorkflowDefinition } from './definition.js';
import { WORKFLOW_RULES, WorkflowRuleError } from './errors.js';
import { closeWithdrawn } from './lifecycle.js';
import { newRun } from './stage.js';
import {
  type Candidate,
  type EngineDeps,
  type Transition,
  type WorkflowState,
  draft,
} from './state.js';

/** The submitter, still acting for the organisation they submitted for: a mover takes nothing along. */
function requireSubmitter(state: WorkflowState, actor: Candidate): void {
  const same =
    state.submitterId === actor.userId && state.submitterOrganisationId === actor.organisationId;
  if (!same) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.notSubmitter,
      'Only the author of the submission can do this.',
    );
  }
}

/**
 * The author recalls a record that is in review, only while no step has recorded a decision,
 * including a `for_information` one (spec 01 R-35). The check runs under the instance lock, so a
 * concurrent decision and a recall cannot both win (ADR-0014 D8).
 */
export function recallWorkflow(
  current: WorkflowState,
  definition: WorkflowDefinition,
  actor: Candidate,
  deps: EngineDeps,
): Transition {
  requireSubmitter(current, actor);
  const decided = current.decisions.some((decision) => decision.cycle === current.cycle);
  if (current.status !== 'open' || decided) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.recallNotAllowed,
      'The record can no longer be recalled.',
    );
  }
  const state = draft(current);
  const run = newRun(state, definition, deps);
  closeWithdrawn(run, 'user');
  return { state, effects: run.effects };
}

/**
 * The owning module withdraws the instance because its source is gone or replaced (ADR-0014 D1).
 * It is recorded as the system's act, never as a person's decision. Closed stays terminal.
 */
export function withdrawBySystem(
  current: WorkflowState,
  definition: WorkflowDefinition,
  reasonCode: string,
  deps: EngineDeps,
): Transition {
  const reason = WORKFLOW_SYSTEM_WITHDRAW_REASONS.find((known) => known === reasonCode);
  if (reason === undefined) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.referenceInvalid,
      'The withdrawal reason is not in the list.',
    );
  }
  if (current.status === 'closed') {
    throw new WorkflowRuleError(WORKFLOW_RULES.instanceClosed, 'The workflow is already closed.');
  }
  const state = draft(current);
  const run = newRun(state, definition, deps);
  closeWithdrawn(run, reason);
  return { state, effects: run.effects };
}

/** The author withdraws a record that was returned and is waiting for a resubmission (spec 01 §5.1). */
export function withdrawReturned(
  current: WorkflowState,
  definition: WorkflowDefinition,
  actor: Candidate,
  deps: EngineDeps,
): Transition {
  requireSubmitter(current, actor);
  if (current.status !== 'awaiting_resubmission') {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.instanceNotAwaitingResubmission,
      'The workflow is not waiting for a resubmission.',
    );
  }
  const state = draft(current);
  const run = newRun(state, definition, deps);
  closeWithdrawn(run, 'user');
  return { state, effects: run.effects };
}
