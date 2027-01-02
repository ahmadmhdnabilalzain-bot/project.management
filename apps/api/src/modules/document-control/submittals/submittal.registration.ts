import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { StepRedating, WorkflowModulePort } from '../../platform/workflow/ports.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { SubmittalReviewRepository } from './submittal-review.repository.js';
import { SubmittalReviewSheets } from './submittal-review-sheet.js';
import { SubmittalReviewersRepository } from './submittal-reviewers.repository.js';
import { SUBMITTAL_RECORD_TYPE } from './submittal.schema.js';
import { SubmittalWorkflow } from './submittal.workflow.js';

/** What the engine needs to run a submittal. The API and the worker's timer job both use it. */
export function submittalRegistration(workflow: SubmittalWorkflow): WorkflowRegistration {
  return { recordType: SUBMITTAL_RECORD_TYPE, module: workflow, resolver: workflow };
}

/** As above, with the rule for moving a review's date, which only the API serves. */
export function redatableSubmittalRegistration(
  workflow: SubmittalWorkflow,
  redating: StepRedating,
): WorkflowRegistration {
  const module: WorkflowModulePort = Object.assign(workflow, { redating });
  return { recordType: SUBMITTAL_RECORD_TYPE, module, resolver: workflow };
}

/** The same record module without a Nest container, for the worker. */
export function buildSubmittalWorkflow(audit: AuditWriter): SubmittalWorkflow {
  const reviews = new SubmittalReviewRepository();
  return new SubmittalWorkflow(
    new RecordGrantService(audit),
    new SubmittalReviewersRepository(new ParticipationRepository()),
    reviews,
    new SubmittalReviewSheets(new Outbox(), reviews),
  );
}
