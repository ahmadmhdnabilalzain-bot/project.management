import type { ModuleSwitches } from '@pm/contracts';
import type { AuditResources, JobDefinition, JobResources, TimerResources } from './define-job.js';
import type { ScheduledJob } from './job-scheduler.js';

/** Which of the declared jobs this worker runs. Each one left out says why in the log. */
export function planJobs(
  definitions: readonly JobDefinition[],
  switches: ModuleSwitches,
  resources: Omit<JobResources, 'timers' | 'audit'>,
  timers?: TimerResources,
  audit?: AuditResources,
): readonly ScheduledJob[] {
  const names = new Set<string>();
  return definitions.flatMap((definition) => {
    const { name, module, everyMs, timeLimitMs, usesTimerLogin, usesAuditLogin, create } =
      definition;
    if (names.has(name)) {
      throw new Error(`Job "${name}" is declared twice.`);
    }
    names.add(name);
    const plan = switches.isEnabled(module)
      ? create({
          ...resources,
          ...(usesTimerLogin && timers && { timers }),
          ...(usesAuditLogin && audit && { audit }),
        })
      : { unavailable: `module "${module}" is switched off` };
    if ('unavailable' in plan) {
      resources.logger.warn({ job: name, reason: plan.unavailable }, 'job not scheduled');
      return [];
    }
    return [{ name, everyMs, timeLimitMs, run: plan.run }];
  });
}
