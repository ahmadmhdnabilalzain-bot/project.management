import { CANONICAL_COPY_FAILURE_CODES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { OVERLAY_REFUSALS } from '../overlay/errors.js';

/** What the job, its consumer and the submit check end a file with, beside the refusals. */
const JOB_CODES = [
  'SOURCE_GONE',
  'SOURCE_TOO_LARGE',
  'SOURCE_CHANGED',
  'SOURCE_INFECTED',
  'SOURCE_REJECTED',
  'LEASE_EXPIRED',
  'EFFECT_TIMEOUT',
];

describe('the failure codes of a canonical copy', () => {
  it('are all in the contract, so that each has words on the screen', () => {
    expect([...CANONICAL_COPY_FAILURE_CODES].sort()).toEqual(
      [...Object.keys(OVERLAY_REFUSALS), ...JOB_CODES].sort(),
    );
  });
});
