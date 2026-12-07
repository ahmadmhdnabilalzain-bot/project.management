import { describe, expect, it } from 'vitest';
import { evaluateClaim } from './claims.js';

describe('evaluateClaim', () => {
  it('accepts any claim when nothing was ever certified', () => {
    expect(evaluateClaim({ claimedPpm: 0, lastCertifiedPpm: null })).toEqual({
      isCorrection: false,
    });
  });

  it('treats whitespace as no reason', () => {
    expect(() =>
      evaluateClaim({ claimedPpm: 1, lastCertifiedPpm: 2, correctionReason: '   ' }),
    ).toThrow(expect.objectContaining({ code: 'PROGRESS_CLAIM_BELOW_CERTIFIED' }) as Error);
  });

  it('ignores a reason on a claim that is not below the certified value', () => {
    expect(evaluateClaim({ claimedPpm: 5, lastCertifiedPpm: 5, correctionReason: 'x' })).toEqual({
      isCorrection: false,
    });
  });

  it('validates its numbers', () => {
    expect(() => evaluateClaim({ claimedPpm: 1_000_001, lastCertifiedPpm: null })).toThrow(
      /between/u,
    );
    expect(() => evaluateClaim({ claimedPpm: 1, lastCertifiedPpm: -1 })).toThrow(/between/u);
  });
});
