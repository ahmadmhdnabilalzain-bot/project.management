/**
 * What the worker needs to fire the workflow timers (ADR-0014 D4): its own login, `pm_timer`, which
 * only lists the timers that are due. The changes a timer makes go through the worker's `pm_app`.
 */
import { z } from 'zod';
import { blankToUndefined } from './env-values.js';

export const WORKFLOW_TIMER_MODES = ['on', 'off'] as const;
export type WorkflowTimerMode = (typeof WORKFLOW_TIMER_MODES)[number];

export const workflowTimerEnvShape = {
  /** `off` fires nothing: deadlines wait. For the time after a database restore (runbook). */
  WORKFLOW_TIMERS: z.enum(WORKFLOW_TIMER_MODES).default('on'),
  WORKFLOW_TIMER_DATABASE_URL: z.preprocess(
    blankToUndefined,
    z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  ),
};

type WorkflowTimerEnv = z.infer<z.ZodObject<typeof workflowTimerEnvShape>>;

/** Outside `local` a deadline must not stay unwatched because nobody set the login. */
export function checkWorkflowTimers(
  env: WorkflowTimerEnv,
  strict: boolean,
  context: z.core.$RefinementCtx,
): void {
  if (strict && env.WORKFLOW_TIMERS === 'on' && env.WORKFLOW_TIMER_DATABASE_URL === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['WORKFLOW_TIMER_DATABASE_URL'],
      message: 'is required by the workflow timers (or set WORKFLOW_TIMERS=off)',
    });
  }
}

export interface WorkflowTimerConfig {
  readonly mode: WorkflowTimerMode;
  /** `null` when the timers are off, or without a login (only possible in the `local` profile). */
  readonly databaseUrl: string | null;
}

export function toWorkflowTimers(env: WorkflowTimerEnv): WorkflowTimerConfig {
  const mode = env.WORKFLOW_TIMERS;
  return { mode, databaseUrl: mode === 'on' ? (env.WORKFLOW_TIMER_DATABASE_URL ?? null) : null };
}
