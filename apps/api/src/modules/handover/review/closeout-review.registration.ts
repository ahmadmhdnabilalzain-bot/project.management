import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { CLOSEOUT_ITEM_RECORD_TYPE } from '../persistence/schema.js';
import { CloseoutReviewers } from './closeout-reviewers.js';
import { CloseoutReviewWorkflow } from './closeout-review.workflow.js';

/** What the engine needs to run a close-out review. The API and the worker both use it. */
export function closeoutReviewRegistration(workflow: CloseoutReviewWorkflow): WorkflowRegistration {
  return { recordType: CLOSEOUT_ITEM_RECORD_TYPE, module: workflow, resolver: workflow };
}

export function buildCloseoutReviewWorkflow(clock: Clock = systemClock): CloseoutReviewWorkflow {
  return new CloseoutReviewWorkflow(new CloseoutReviewers(new ParticipationRepository()), clock);
}
