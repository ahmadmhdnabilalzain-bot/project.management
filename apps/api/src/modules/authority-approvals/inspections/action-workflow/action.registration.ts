import { AuditWriter } from '../../../../platform/audit/audit-writer.js';
import { type Clock, systemClock } from '../../../../platform/events/clock.js';
import { ParticipationRepository } from '../../../auth-session/index.js';
import type { WorkflowRegistration } from '../../../platform/workflow/workflow-registry.js';
import { AuthorityVisitRepository } from '../inspection.repository.js';
import { AUTHORITY_ACTION_RECORD_TYPE } from './action.runs.js';
import { AuthorityActionWorkflow } from './action.workflow.js';

/** What the engine needs to run an action. The API and the worker both use it. */
export function authorityActionRegistration(
  workflow: AuthorityActionWorkflow,
): WorkflowRegistration {
  return { recordType: AUTHORITY_ACTION_RECORD_TYPE, module: workflow, resolver: workflow };
}

export function buildAuthorityActionWorkflow(clock: Clock = systemClock): AuthorityActionWorkflow {
  return new AuthorityActionWorkflow(
    new AuthorityVisitRepository(),
    new ParticipationRepository(),
    new AuditWriter(),
    clock,
  );
}
