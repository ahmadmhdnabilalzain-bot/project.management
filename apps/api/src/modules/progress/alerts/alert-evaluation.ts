/**
 * The daily evaluation of the delay rules (design §4.2): a date passes although nothing happens, so
 * every project is judged each day. The job runs every hour and does nothing before 06:00 in Dubai;
 * a second run on a day changes only what changed since.
 */
import type { Database } from '../../../platform/database/database.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { errorClassName } from '../../../platform/events/consumers/error-sanitiser.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { tenantOfInstallation } from '../../../platform/installation/installation-tenant.js';
import type { JobContext, JobRun } from '../../../platform/jobs/define-job.js';
import { forEachProject } from '../../../platform/jobs/project-pass.js';
import { evaluateProject } from './evaluate-project.js';
import { evaluatorOf } from './evaluator.js';

const JOB = 'progress.alert-evaluation';
/** 06:00 in Dubai, which is UTC+4 all year. */
const FIRST_HOUR_UTC = 2;
const LAST_HOUR_UTC = 20;

type Counts = Record<'projects' | 'raised' | 'escalated' | 'cleared' | 'failed', number>;

export interface AlertEvaluationOptions {
  readonly now?: () => Date;
  /** The tenant to evaluate; the one of the installation unless a test names it. */
  readonly findTenant?: (database: Database) => Promise<string | undefined>;
}

const isWorkingHour = (now: Date): boolean => {
  const hour = now.getUTCHours();
  return hour >= FIRST_HOUR_UTC && hour < LAST_HOUR_UTC;
};

export function alertEvaluationRun(
  database: Database,
  logger: EventLogger,
  { now = () => new Date(), findTenant = tenantOfInstallation }: AlertEvaluationOptions = {},
): JobRun {
  const evaluator = evaluatorOf(new Outbox(), now);

  return async (context: JobContext) => {
    const counts: Counts = { projects: 0, raised: 0, escalated: 0, cleared: 0, failed: 0 };
    const instant = now();
    // 20:00 to 02:00 UTC is 00:00 to 06:00 in Dubai: the night.
    if (!isWorkingHour(instant)) return counts;
    const tenantId = await findTenant(database);
    if (tenantId === undefined) {
      logger.warn({ job: JOB }, 'no single tenant: nothing evaluated');
      return counts;
    }
    const today = dubaiDateOf(instant);
    // One failure stays with its project: the rest of the installation goes on.
    counts.projects = await forEachProject(database, tenantId, context, async (projectId) => {
      try {
        const done = await database.withScope({ tenantId, projectId }, (tx) =>
          evaluateProject(tx, evaluator, { tenantId, projectId, today }),
        );
        counts.raised += done.raised;
        counts.escalated += done.escalated;
        counts.cleared += done.cleared;
      } catch (error) {
        counts.failed += 1;
        logger.warn(
          { job: JOB, projectId, code: 'PROGRESS_ALERTS_FAILED', cause: errorClassName(error) },
          'the delay alerts could not be evaluated; it is tried again at the next run',
        );
      }
      // A project is judged in one transaction: there is no place inside it to stop at.
      return undefined;
    });
    return counts;
  };
}
