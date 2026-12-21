import type { WorkflowCloseOutcome, WorkflowSystemWithdrawReason } from '@pm/contracts';
import { type Run, cancelOpenSteps, openNextStage, stageResult } from './stage.js';
import type { WorkflowState } from './state.js';

const DECISIVE = new Set(['approved', 'approved_with_comments', 'deemed_accepted']);

/** The last non-informational decision of the current cycle, or null (ADR-0014 D3). */
function lastDecisive(state: WorkflowState): WorkflowState['decisiveOutcome'] {
  for (const decision of [...state.decisions].reverse()) {
    if (decision.cycle === state.cycle && DECISIVE.has(decision.outcome)) {
      return decision.outcome as WorkflowState['decisiveOutcome'];
    }
  }
  return null;
}

/** Closes the instance for a completed chain. `lastOutcome` is the result of the last stage that completed. */
export function closeForOutcome(run: Run, lastOutcome: string, closedBy: 'user' | 'system'): void {
  const { state } = run;
  cancelOpenSteps(run);
  const closeOutcome: WorkflowCloseOutcome =
    lastOutcome === 'for_information' ? 'noted' : (lastOutcome as WorkflowCloseOutcome);
  state.status = 'closed';
  state.closeOutcome = closeOutcome;
  state.decisiveOutcome = lastDecisive(state);
  state.closedBy = closedBy;
  state.rowVersion += 1;
  run.effects.push({ type: 'closed' });
}

/** A cycle ends with a return: the instance waits for the author to resubmit (spec 01: Rejected is not terminal). */
export function endCycle(run: Run, outcome: 'revise_and_resubmit' | 'rejected'): void {
  cancelOpenSteps(run);
  run.state.status = 'awaiting_resubmission';
  run.state.rowVersion += 1;
  run.effects.push({ type: 'returned', outcome });
}

/**
 * Closes the instance as withdrawn: by the author (recall, or while it awaited resubmission), or
 * by the system for the owning module, which must say why.
 */
export function closeWithdrawn(run: Run, by: 'user' | WorkflowSystemWithdrawReason): void {
  const { state } = run;
  cancelOpenSteps(run);
  state.status = 'closed';
  state.closeOutcome = 'withdrawn';
  state.decisiveOutcome = null;
  state.closedBy = by === 'user' ? 'user' : 'system';
  state.closeReasonCode = by === 'user' ? null : by;
  state.rowVersion += 1;
  run.effects.push({ type: 'closed' });
}

/**
 * After a step is decided: complete the stage if its join is satisfied, then end the cycle on a
 * return, open the next stage, or close. `any` and `n_of_m` cancel the rest of the stage.
 */
export async function advanceAfterDecision(
  run: Run,
  stageIndex: number,
  closedBy: 'user' | 'system',
): Promise<void> {
  const result = stageResult(run, stageIndex);
  if (!result.done || result.outcome === null) {
    run.state.rowVersion += 1;
    return;
  }
  cancelOpenSteps(run, stageIndex);
  if (result.outcome === 'revise_and_resubmit' || result.outcome === 'rejected') {
    endCycle(run, result.outcome);
    return;
  }
  const opened = await openNextStage(run, stageIndex + 1);
  if (opened) {
    run.state.rowVersion += 1;
    return;
  }
  closeForOutcome(run, result.outcome, closedBy);
}
