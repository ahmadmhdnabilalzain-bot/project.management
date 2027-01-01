import { ParticipationRepository } from '../../auth-session/index.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { Outbox } from '../../../platform/events/outbox.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { ContractRecords } from '../../contracts/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { VariationReviewers } from '../approval/variation.reviewers.js';
import { allows } from '../variation.decisions.js';
import { EOT_RECORD_TYPE } from './approval-chain.js';
import { claimAcceptance } from './eot.acceptance.js';
import { EotRecords } from './eot.records.js';
import { EotWorkflow } from './eot.workflow.js';

/** What the engine needs to run a claim's approval. The API and the worker both use it. */
export function eotRegistration(workflow: EotWorkflow): WorkflowRegistration {
  return { recordType: EOT_RECORD_TYPE, module: workflow, resolver: workflow };
}

/** For the worker, which has no container. */
export function buildEotWorkflow(
  audit: Pick<AuditWriter, 'record'>,
  moneyGuard: Pick<MoneyGuard, 'checkAll'>,
  clock: Clock = systemClock,
): EotWorkflow {
  const outbox = new Outbox({ clock });
  return new EotWorkflow(
    new VariationReviewers(new ParticipationRepository(), (person, permission) =>
      allows({}, person, permission),
    ),
    new EotRecords(audit, outbox),
    claimAcceptance(new ParticipationRepository(), {
      moneyGuard,
      records: new ContractRecords(audit, outbox),
    }),
    clock,
  );
}
