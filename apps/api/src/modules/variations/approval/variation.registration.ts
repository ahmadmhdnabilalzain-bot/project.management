import { ParticipationRepository } from '../../auth-session/index.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { Outbox } from '../../../platform/events/outbox.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { allows } from '../variation.decisions.js';
import { VariationRecords } from '../variation.records.js';
import { VariationReviewers } from './variation.reviewers.js';
import { VARIATION_RECORD_TYPE } from './variation.rounds.js';
import { VARIATION_TEMPLATE_KEY } from './variation.chain.js';
import { VariationWorkflow } from './variation.workflow.js';

/** What the engine needs to run a variation's approval. The API and the worker both use it. */
export function variationRegistration(workflow: VariationWorkflow): WorkflowRegistration {
  return {
    recordType: VARIATION_RECORD_TYPE,
    module: workflow,
    resolver: workflow,
    templateKeys: [VARIATION_TEMPLATE_KEY],
  };
}

/** For the worker, which has no container. */
export function buildVariationWorkflow(
  audit: Pick<AuditWriter, 'record'>,
  clock: Clock = systemClock,
): VariationWorkflow {
  return new VariationWorkflow(
    new VariationReviewers(new ParticipationRepository(), (person, permission) =>
      allows({}, person, permission),
    ),
    new VariationRecords(audit, new Outbox({ clock })),
    clock,
  );
}
