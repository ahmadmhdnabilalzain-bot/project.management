import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import {
  CLOSEOUT_DUE_REQUEST_RECORD_TYPE,
  CLOSEOUT_ITEM_RECORD_TYPE,
  CLOSEOUT_WAIVER_RECORD_TYPE,
} from '../persistence/schema.js';
import { CloseoutDeciders } from './closeout-deciders.js';
import { CloseoutDueRequestWorkflow } from './closeout-due-request.workflow.js';
import { CloseoutReviewWorkflow } from './closeout-review.workflow.js';
import { CloseoutWaiverWorkflow } from './closeout-waiver.workflow.js';

/** What the engine needs to run handover's three approvals. The API and the worker both use it. */
export function handoverRegistrations(
  audit: Pick<AuditWriter, 'record'> = new AuditWriter(),
  clock: Clock = systemClock,
): readonly WorkflowRegistration[] {
  const deciders = new CloseoutDeciders(new ParticipationRepository());
  const review = new CloseoutReviewWorkflow(deciders, audit, clock);
  const waiver = new CloseoutWaiverWorkflow(deciders, audit, clock);
  const dueDate = new CloseoutDueRequestWorkflow(deciders, audit, clock);
  return [
    { recordType: CLOSEOUT_DUE_REQUEST_RECORD_TYPE, module: dueDate, resolver: dueDate },
    { recordType: CLOSEOUT_ITEM_RECORD_TYPE, module: review, resolver: review },
    { recordType: CLOSEOUT_WAIVER_RECORD_TYPE, module: waiver, resolver: waiver },
  ];
}
