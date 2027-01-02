import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { InspectionRepository } from './inspection.repository.js';
import { InspectionReviewers } from './inspection.reviewers.js';
import { recordTypeOf } from './inspection.access.js';
import { InspectionWorkflow } from './inspection.workflow.js';

/** What the engine needs to run a work inspection. The API and the worker both use it. */
export function inspectionRegistrations(workflow: InspectionWorkflow): WorkflowRegistration[] {
  return (['work', 'material'] as const).map((kind) => ({
    recordType: recordTypeOf(kind),
    module: workflow,
    resolver: workflow,
  }));
}

export function buildInspectionWorkflow(clock: Clock = systemClock): InspectionWorkflow {
  return new InspectionWorkflow(
    new InspectionRepository(),
    new InspectionReviewers(new ParticipationRepository()),
    clock,
  );
}
