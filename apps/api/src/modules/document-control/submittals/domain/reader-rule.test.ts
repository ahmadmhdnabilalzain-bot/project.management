import { describe, expect, it } from 'vitest';
import {
  isSharedKind,
  reachesReaders,
  READS_EVERY_SUBMITTAL,
  READS_ITS_TRADES,
} from './reader-rule.js';
import { SUBMITTAL_KINDS } from './submittal-requirements.js';

describe('who reads a submittal without a step of it', () => {
  it("is the client's side, the lead consultant and supervision for every submittal", () => {
    expect([...READS_EVERY_SUBMITTAL].sort()).toEqual([
      'cost_consultant',
      'developer',
      'lead_consultant',
      'pmc',
      'supervision_consultant',
    ]);
  });

  it('gives a design office its own trades alone, and nobody else anything', () => {
    expect([...READS_ITS_TRADES].sort()).toEqual(['design_subconsultant', 'mep_consultant']);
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
