import { describe, expect, it } from 'vitest';
import type { SignatureReading } from '../ports.js';
import { levelRequired } from './signature-checks.js';

const reading = {
  steps: new Map([['review', 'pm-password']]),
} as unknown as SignatureReading;

describe('the level a signature is verified against', () => {
  it('is the level of the step its statement names', () => {
    expect(levelRequired(reading, 'review')).toBe('pm-password');
  });

  it('is the second factor when the statement names no step, or one that is not listed', () => {
    expect(levelRequired(reading, undefined)).toBe('pm-mfa');
    expect(levelRequired(reading, 'another')).toBe('pm-mfa');
  });
});
