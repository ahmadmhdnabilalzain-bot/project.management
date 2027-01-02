import { CalendarService, DrizzleCalendarSettings } from '../../platform/calendar/index.js';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { ParticipationRepository } from '../auth-session/index.js';
import type { WorkflowRegistration } from '../platform/workflow/workflow-registry.js';
import { DecisionAnswerers } from './decision.answerers.js';
import { DecisionRepository } from './decision.repository.js';
import { DECISION_RECORD_TYPE } from './decision.schema.js';
import { type ApprovalSignatures, UNSIGNED_APPROVALS_REFUSED } from './decision.signing.js';
import { DecisionWorkflow } from './decision.workflow.js';

/** What the engine needs to run a decision. The API and the worker both use it. */
export function decisionRegistration(workflow: DecisionWorkflow): WorkflowRegistration {
  return { recordType: DECISION_RECORD_TYPE, module: workflow, resolver: workflow };
}

export function buildDecisionWorkflow(
  audit: AuditWriter,
  clock: Clock = systemClock,
  signatures: ApprovalSignatures = UNSIGNED_APPROVALS_REFUSED,
): DecisionWorkflow {
  const calendars = new CalendarService(new DrizzleCalendarSettings());
  return new DecisionWorkflow({
    repository: new DecisionRepository(),
    answerers: new DecisionAnswerers(new ParticipationRepository()),
    grants: new RecordGrantService(audit),
    calendar: (tx) => calendars.forTenant(tx),
    clock,
    signatures,
  });
}
