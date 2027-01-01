import { RAISABLE_DEVIATION_KINDS } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { raisableKinds } from './raisable.js';

describe('who may raise which deviation', () => {
  it.each([
    ['contractor', 'main_contractor'],
    ['consultant', 'lead_consultant'],
    ['consultant', undefined],
  ] as const)('lets a %s (%s) raise every kind', (partyType, partyTypeId) => {
    expect(raisableKinds({ partyType, ...(partyTypeId && { partyTypeId }) })).toEqual(
      RAISABLE_DEVIATION_KINDS,
    );
  });

  it.each([
    ['developer', undefined],
    ['consultant', 'pmc'],
    ['consultant', 'cost_consultant'],
    ['subcontractor', 'domestic_subcontractor'],
  ] as const)('limits a %s (%s) to a sample mismatch', (partyType, partyTypeId) => {
    expect(raisableKinds({ partyType, ...(partyTypeId && { partyTypeId }) })).toEqual([
      'sample_mismatch',
    ]);
  });
});
