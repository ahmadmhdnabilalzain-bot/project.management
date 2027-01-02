import {
  baselineProgrammeLockedV1,
  progressEntryRecordedV1,
  progressNodeCertifiedV1,
  progressWeightSetActivatedV1,
} from '@pm/contracts';
import {
  type ConsumerDefinition,
  defineConsumer,
} from '../../../platform/events/consumers/define-consumer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { evaluateProject } from './evaluate-project.js';
import { evaluatorOf } from './evaluator.js';

export const ALERT_CONSUMER = 'progress.alert-evaluator';

/** What changes the figures that the delay rules read. */
const EVENTS = [
  progressEntryRecordedV1.type,
  progressNodeCertifiedV1.type,
  progressWeightSetActivatedV1.type,
  baselineProgrammeLockedV1.type,
];

/** Judges the project again as soon as its figures or its plan change. */
export function progressAlertConsumer(now: () => Date = () => new Date()): ConsumerDefinition {
  const evaluator = evaluatorOf(new Outbox(), now);
  return defineConsumer({
    name: ALERT_CONSUMER,
    module: 'progress',
    subscribes: EVENTS,
    projectBound: EVENTS,
    ordering: 'none',
    runAs: { systemCapability: ALERT_CONSUMER },
    handler: async ({ tx, event }) => {
      const { tenantId, projectId } = event.envelope;
      if (projectId === null) throw new Error('A project-bound event always names its project.');
      await evaluateProject(tx, evaluator, { tenantId, projectId, today: dubaiDateOf(now()) });
    },
  });
}
