import type { ModuleSwitches } from '@pm/contracts';
import type { JobDefinition, JobResources } from './define-job.js';
import type { ScheduledJob } from './job-scheduler.js';

/** Which of the declared jobs this worker runs. Each one left out says why in the log. */
export function planJobs(
  definitions: readonly JobDefinition[],
  switches: ModuleSwitches,
  resources: JobResources,
): readonly ScheduledJob[] {
  const names = new Set<string>();
  return definitions.flatMap(({ name, module, everyMs, timeLimitMs, create }) => {
    if (names.has(name)) {
      throw new Error(`Job "${name}" is declared twice.`);
    }
    names.add(name);
    const plan = switches.isEnabled(module)
      ? create(resources)
      : { unavailable: `module "${module}" is switched off` };
    if ('unavailable' in plan) {
      resources.logger.warn({ job: name, reason: plan.unavailable }, 'job not scheduled');
      return [];
    }
    return [{ name, everyMs, timeLimitMs, run: plan.run }];
  });
}
