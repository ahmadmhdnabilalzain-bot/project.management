import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { BOQ_RECORD_TYPE } from '../persistence/schema.js';
import { BoqReviewers } from './boq-reviewers.js';
import { BoqWorkflow } from './boq.workflow.js';

/** What the engine needs to run a review of a bill. The API and the worker both use it. */
export function boqRegistration(workflow: BoqWorkflow): WorkflowRegistration {
  return { recordType: BOQ_RECORD_TYPE, module: workflow, resolver: workflow };
}

/** The same record module without a Nest container, for the worker. */
export const buildBoqWorkflow = (audit: AuditWriter): BoqWorkflow =>
  new BoqWorkflow(new BoqReviewers(new ParticipationRepository()), new RecordGrantService(audit));
