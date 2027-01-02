import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import { ParticipationRepository } from '../auth-session/index.js';
import type { WorkflowRegistration } from '../platform/workflow/workflow-registry.js';
import { BLOCKER_RECORD_TYPE } from './blocker.chain.js';
import { BlockerRepository } from './blocker.repository.js';
import { BlockerReviewers } from './blocker.reviewers.js';
import { BlockerWorkflow } from './blocker.workflow.js';

/** What the engine needs to run a blocker. The API and the worker both use it. */
export function blockerRegistration(workflow: BlockerWorkflow): WorkflowRegistration {
  return { recordType: BLOCKER_RECORD_TYPE, module: workflow, resolver: workflow };
}

export function buildBlockerWorkflow(
  audit: AuditWriter = new AuditWriter(),
  clock: Clock = systemClock,
): BlockerWorkflow {
  return new BlockerWorkflow({
    repository: new BlockerRepository(),
    reviewers: new BlockerReviewers(new ParticipationRepository()),
    audit,
    outbox: new Outbox(),
    clock,
  });
}
