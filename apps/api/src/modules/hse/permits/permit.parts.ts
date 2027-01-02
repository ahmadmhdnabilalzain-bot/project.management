/**
 * Puts the permit classes together, once, for the API's module, the worker's timer job and the
 * expiry sweep. Each takes what it needs of them.
 */
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { Outbox } from '../../../platform/events/outbox.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { HseLimitRepository } from '../limits/hse-limit.repository.js';
import { PermitEvaluation } from './permit.evaluation.js';
import { PermitRepository } from './permit.repository.js';
import { PermitReviewers } from './permit.reviewers.js';
import { PERMIT_RECORD_TYPE, PermitTransitions } from './permit.transitions.js';
import { PermitWorkflow } from './permit.workflow.js';

export function buildPermitWorkflow(
  audit: AuditWriter,
  clock: Clock = systemClock,
): PermitWorkflow {
  const repository = new PermitRepository();
  return new PermitWorkflow({
    repository,
    reviewers: new PermitReviewers(new ParticipationRepository()),
    evaluation: new PermitEvaluation(repository, new HseLimitRepository()),
    transitions: new PermitTransitions({ repository, audit, outbox: new Outbox() }),
    clock,
  });
}

/** What the engine needs to run a permit. The API and the worker both use it. */
export function permitRegistration(workflow: PermitWorkflow): WorkflowRegistration {
  return { recordType: PERMIT_RECORD_TYPE, module: workflow, resolver: workflow };
}
