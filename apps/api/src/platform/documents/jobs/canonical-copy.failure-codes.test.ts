import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CANONICAL_COPY_FAILURE_CODES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { RUNNER_JOB_CODES } from '../../events/consumers/run-outside-effect.js';
import { OVERLAY_REFUSALS } from '../overlay/errors.js';
import { REFUSED_BY_UPLOAD } from './canonical-copy-readiness.js';
import { SOURCE_FAILURES } from './canonical-copy.consumer.js';
import { publicCopyFailure, STAND_IN_FAILURES } from './copy-failure.js';

describe('the failure codes of a canonical copy', () => {
  it('are all in the contract, so that each has words on the screen', () => {
    const raised = new Set<string | undefined>([
      ...Object.keys(OVERLAY_REFUSALS),
      ...SOURCE_FAILURES,
      ...RUNNER_JOB_CODES,
      ...Object.values(REFUSED_BY_UPLOAD),
      ...STAND_IN_FAILURES,
    ]);

    expect([...CANONICAL_COPY_FAILURE_CODES].sort()).toEqual([...raised].sort());
  });

  // A code written in place would be in none of the lists above.
  it('are never written in place in the job', () => {
    const source = readFileSync(resolve(import.meta.dirname, 'canonical-copy.consumer.ts'), 'utf8');

    expect(source).not.toMatch(/EffectFailure\(\s*['"`]/);
  });

  it.each(['HANDLER_RETRYABLE', 'DB_UNAVAILABLE', 'JOB_NOT_CLAIMABLE'])(
    'never give %s to a reader',
    (code) => {
      expect(publicCopyFailure(code, false)).toBe('SERVICE_FAULT');
      expect(publicCopyFailure(code, true)).toBe('FAILED');
    },
  );
});
