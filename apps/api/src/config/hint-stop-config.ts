/**
 * The kill switches of the AI hints (design ai-review-hints 9.4), read the same way by the API and
 * the worker: everything, or single checks. A change takes effect when the process starts again.
 */
import { z } from 'zod';
import type { HintStops } from '../modules/hints/monitoring/stops.js';

const list = (value: string): string[] =>
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');

export const hintStopEnvShape = {
  AI_HINTS_KILLED: z.enum(['true', 'false']).default('false'),
  AI_HINTS_DISABLED_CHECKS: z
    .string()
    .default('')
    .refine(
      (value) => list(value).every((id) => /^R1-\d{2}$/u.test(id)),
      'must be check ids such as R1-01, separated by commas',
    ),
};

export const toHintStops = (env: {
  readonly AI_HINTS_KILLED: 'true' | 'false';
  readonly AI_HINTS_DISABLED_CHECKS: string;
}): HintStops => ({
  all: env.AI_HINTS_KILLED === 'true',
  checks: new Set(list(env.AI_HINTS_DISABLED_CHECKS)),
});
