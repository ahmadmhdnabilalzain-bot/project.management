import { ParticipationRepository } from '../../auth-session/index.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { Outbox } from '../../../platform/events/outbox.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { VariationReviewers } from '../approval/variation.reviewers.js';
import { allows } from '../variation.decisions.js';
import { VariationRecords } from '../variation.records.js';
import { DEVIATION_RECORD_TYPE, DEVIATION_TEMPLATE_KEY } from './approval-chain.js';
import { DeviationWorkflow } from './deviation.workflow.js';

/** What the engine needs to run a deviation's approval. The API and the worker both use it. */
export function deviationRegistration(workflow: DeviationWorkflow): WorkflowRegistration {
  const record = { recordType: DEVIATION_RECORD_TYPE, templateKeys: [DEVIATION_TEMPLATE_KEY] };
  return { ...record, module: workflow, resolver: workflow };
}

/** For the worker, which has no container. */
export function buildDeviationWorkflow(
  audit: Pick<AuditWriter, 'record'>,
  clock: Clock = systemClock,
): DeviationWorkflow {
  return new DeviationWorkflow(
    new VariationReviewers(new ParticipationRepository(), (person, permission) =>
      allows({}, person, permission),
    ),
    new VariationRecords(audit, new Outbox({ clock })),
    clock,
  );
}
