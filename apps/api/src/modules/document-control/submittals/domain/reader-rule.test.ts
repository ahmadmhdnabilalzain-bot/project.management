import { describe, expect, it } from 'vitest';
import { isReaderClass, isSharedKind, reachesReaders } from './reader-rule.js';
import { SUBMITTAL_KINDS } from './submittal-requirements.js';

describe('who reads a submittal without a step of it', () => {
  it('is the developer side and the consultant offices', () => {
    expect(['developer', 'consultant'].every(isReaderClass)).toBe(true);
    for (const other of ['contractor', 'subcontractor', 'supplier', 'verifier', 'financier']) {
      expect(isReaderClass(other), other).toBe(false);
    }
  });

  it("starts with the first step that is not the contractor's own check", () => {
    expect(reachesReaders('contractorCheck')).toBe(false);
    expect(reachesReaders('consultantReview')).toBe(true);
  });

  it('covers the kinds without prices, and no kind it has not been told about', () => {
    expect(SUBMITTAL_KINDS.every(isSharedKind)).toBe(true);
    expect(isSharedKind('boq')).toBe(false);
  });
});
