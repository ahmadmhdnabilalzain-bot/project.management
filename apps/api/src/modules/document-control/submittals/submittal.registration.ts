import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { SubmittalReviewRepository } from './submittal-review.repository.js';
import { SubmittalReviewersRepository } from './submittal-reviewers.repository.js';
import { SUBMITTAL_RECORD_TYPE } from './submittal.schema.js';
import { SubmittalWorkflow } from './submittal.workflow.js';

/** What the engine needs to run a submittal. The API and the worker's timer job both use it. */
export function submittalRegistration(workflow: SubmittalWorkflow): WorkflowRegistration {
  return { recordType: SUBMITTAL_RECORD_TYPE, module: workflow, resolver: workflow };
}

/** The same record module without a Nest container, for the worker. */
export function buildSubmittalWorkflow(audit: AuditWriter): SubmittalWorkflow {
  return new SubmittalWorkflow(
    new RecordGrantService(audit),
    new SubmittalReviewersRepository(new ParticipationRepository()),
    new SubmittalReviewRepository(),
  );
}
