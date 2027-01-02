import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { InspectionReviewers } from '../inspections/inspection.reviewers.js';
import { ItpRepository } from './itp.repository.js';
import { ITP_RECORD_TYPE, ItpWorkflow } from './itp.workflow.js';

/** What the engine needs to run a plan's approval. The API and the worker both use it. */
export function itpRegistration(workflow: ItpWorkflow): WorkflowRegistration {
  return { recordType: ITP_RECORD_TYPE, module: workflow, resolver: workflow };
}

export function buildItpWorkflow(clock: Clock = systemClock): ItpWorkflow {
  return new ItpWorkflow(
    new ItpRepository(),
    new InspectionReviewers(new ParticipationRepository()),
    clock,
  );
}
