import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { WAIVER_TEMPLATE_KEY } from './authority-waiver.chain.js';
import { AuthorityRegisterRepository } from './authority-register.repository.js';
import { AuthorityWaiverWorkflow } from './authority-waiver.workflow.js';

export const AUTHORITY_REQUIREMENT_RECORD_TYPE = 'authority_requirement';

/** What the engine needs to run a waiver. The API and the worker both use it. */
export function authorityWaiverRegistration(
  workflow: AuthorityWaiverWorkflow,
): WorkflowRegistration {
  const record = {
    recordType: AUTHORITY_REQUIREMENT_RECORD_TYPE,
    templateKeys: [WAIVER_TEMPLATE_KEY],
  };
  return { ...record, module: workflow, resolver: workflow };
}

export function buildAuthorityWaiverWorkflow(clock: Clock = systemClock): AuthorityWaiverWorkflow {
  return new AuthorityWaiverWorkflow(
    new AuthorityRegisterRepository(),
    new ParticipationRepository(),
    new AuditWriter(),
    clock,
  );
}
