import { ParticipationRepository } from '../../auth-session/index.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { Outbox } from '../../../platform/events/outbox.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { VariationReviewers } from '../approval/variation.reviewers.js';
import { allows } from '../variation.decisions.js';
import { VariationRecords } from '../variation.records.js';
import { SUBCONTRACT_VARIATION_RECORD_TYPE } from './subcontract.chain.js';
import { SubcontractVariationWorkflow } from './subcontract.workflow.js';

/** What the engine needs to run the assessment. The API and the worker both use it. */
export function subcontractVariationRegistration(
  workflow: SubcontractVariationWorkflow,
): WorkflowRegistration {
  return { recordType: SUBCONTRACT_VARIATION_RECORD_TYPE, module: workflow, resolver: workflow };
}

/** For the worker, which has no container. */
export function buildSubcontractVariationWorkflow(
  audit: Pick<AuditWriter, 'record'>,
  clock: Clock = systemClock,
): SubcontractVariationWorkflow {
  return new SubcontractVariationWorkflow(
    new VariationReviewers(new ParticipationRepository(), (person, permission) =>
      allows({}, person, permission),
    ),
    new VariationRecords(audit, new Outbox({ clock })),
  );
}
