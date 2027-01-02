import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { HoldPointRepository } from './hold-point.repository.js';
import { InspectionRepository } from './inspection.repository.js';
import { InspectionReviewers } from './inspection.reviewers.js';
import { INSPECTION_RECORD_TYPE } from './inspection.service.js';
import { InspectionWorkflow } from './inspection.workflow.js';

/** What the engine needs to run a work inspection. The API and the worker both use it. */
export function inspectionRegistration(workflow: InspectionWorkflow): WorkflowRegistration {
  return { recordType: INSPECTION_RECORD_TYPE, module: workflow, resolver: workflow };
}

export function buildInspectionWorkflow(clock: Clock = systemClock): InspectionWorkflow {
  return new InspectionWorkflow(
    new InspectionRepository(),
    new InspectionReviewers(new ParticipationRepository()),
    { points: new HoldPointRepository(), outbox: new Outbox() },
    clock,
  );
}
