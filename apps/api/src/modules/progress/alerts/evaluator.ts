/** The evaluator with its repositories, as the consumer, the job and the routes build it. */
import type { Outbox } from '../../../platform/events/outbox.js';
import { MilestoneRepository } from '../milestones/milestone.repository.js';
import { ProgressReadRepository } from '../progress-read.repository.js';
import { AlertRepository } from './alert.repository.js';
import type { EvaluatorDependencies } from './evaluate-project.js';

export function evaluatorOf(
  outbox: Pick<Outbox, 'emit'>,
  now: () => Date = () => new Date(),
): EvaluatorDependencies {
  return {
    reads: new ProgressReadRepository(),
    milestones: new MilestoneRepository(),
    alerts: new AlertRepository(),
    outbox,
    now,
  };
}
