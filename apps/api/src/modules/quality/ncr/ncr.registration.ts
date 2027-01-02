import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { InspectionReviewers } from '../inspections/inspection.reviewers.js';
import { NCR_RECORD_TYPE } from './ncr.changes.js';
import { NCR_CAPA_TEMPLATE_KEY } from './ncr-chain.js';
import { NcrRepository } from './ncr.repository.js';
import { NcrWorkflow } from './ncr.workflow.js';

/** What the engine needs to run a report's acceptance. The API and the worker both use it. */
export function ncrRegistration(workflow: NcrWorkflow): WorkflowRegistration {
  return {
    recordType: NCR_RECORD_TYPE,
    module: workflow,
    resolver: workflow,
    templateKeys: [NCR_CAPA_TEMPLATE_KEY],
  };
}

export function buildNcrWorkflow(clock: Clock = systemClock): NcrWorkflow {
  return new NcrWorkflow(
    new NcrRepository(),
    new InspectionReviewers(new ParticipationRepository()),
    clock,
  );
}
