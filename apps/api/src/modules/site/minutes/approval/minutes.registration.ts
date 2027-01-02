import { AuditWriter } from '../../../../platform/audit/audit-writer.js';
import { type Clock, systemClock } from '../../../../platform/events/clock.js';
import { ParticipationRepository } from '../../../auth-session/index.js';
import type { WorkflowRegistration } from '../../../platform/workflow/workflow-registry.js';
import { MinutesRepository } from '../minutes.repository.js';
import { MinutesApprovers } from './minutes-approvers.js';
import { CommentsRepository } from '../comments/comments.repository.js';
import { MinutesWorkflow } from './minutes.workflow.js';

export const MINUTES_RECORD_TYPE = 'meeting_minutes';

/** What the engine needs to run a minutes approval. The API and the worker both use it. */
export function minutesRegistration(workflow: MinutesWorkflow): WorkflowRegistration {
  return { recordType: MINUTES_RECORD_TYPE, module: workflow, resolver: workflow };
}

export function buildMinutesWorkflow(clock: Clock = systemClock): MinutesWorkflow {
  return new MinutesWorkflow(
    new MinutesRepository(),
    new MinutesApprovers(new ParticipationRepository()),
    new AuditWriter(),
    clock,
    new CommentsRepository(),
  );
}
