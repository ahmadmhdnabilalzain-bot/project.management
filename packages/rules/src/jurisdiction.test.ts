import { describe, expect, it } from 'vitest';
import {
  emirate,
  federal,
  freeZone,
  isMoreSpecificWithin,
  jurisdictionChain,
  jurisdictionId,
  jurisdictionSchema,
} from './jurisdiction.js';

describe('jurisdiction', () => {
  it('builds_canonical_ids', () => {
    expect(jurisdictionId(federal)).toBe('federal');
    expect(jurisdictionId(emirate('abu_dhabi'))).toBe('emirate:abu_dhabi');
    expect(jurisdictionId(freeZone('dubai', 'example_zone'))).toBe('free_zone:dubai:example_zone');
  });

  it('orders_the_chain_most_specific_first', () => {
    expect(jurisdictionChain(federal).map(jurisdictionId)).toEqual(['federal']);
    expect(jurisdictionChain(emirate('dubai')).map(jurisdictionId)).toEqual([
      'emirate:dubai',
      'federal',
    ]);
    expect(jurisdictionChain(freeZone('dubai', 'example_zone')).map(jurisdictionId)).toEqual([
      'free_zone:dubai:example_zone',
      'emirate:dubai',
      'federal',
    ]);
  });

  it('knows_which_jurisdictions_sit_inside_which', () => {
    expect(isMoreSpecificWithin(emirate('dubai'), federal)).toBe(true);
    expect(isMoreSpecificWithin(freeZone('dubai', 'z'), emirate('dubai'))).toBe(true);
    expect(isMoreSpecificWithin(freeZone('dubai', 'z'), emirate('sharjah'))).toBe(false);
    expect(isMoreSpecificWithin(federal, emirate('dubai'))).toBe(false);
    expect(isMoreSpecificWithin(emirate('dubai'), emirate('dubai'))).toBe(false);
  });

  it.each([
    { level: 'emirate', emirate: 'atlantis' },
    { level: 'free_zone', code: 'Z', emirate: 'dubai' },
    { level: 'federal', extra: 1 },
    {},
  ])('rejects_the_malformed_jurisdiction_%j', (value) => {
    expect(jurisdictionSchema.safeParse(value).success).toBe(false);
  });
});
