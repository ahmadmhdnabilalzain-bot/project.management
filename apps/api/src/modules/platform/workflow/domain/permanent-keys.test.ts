import { describe, expect, it } from 'vitest';
import { definition, serial, step } from './fixtures.js';
import { missingPermanentKeys } from './permanent-keys.js';

const checked = definition(
  serial(step('prepare'), step('review', { constraints: { actorNot: ['step:prepare.actor'] } })),
);
const renamed = definition(serial(step('draft'), step('review')));

describe('the keys a maker-checker rule relies on', () => {
  it('cannot be dropped or renamed, even two versions later', () => {
    expect(missingPermanentKeys([checked], renamed)).toEqual([
      expect.objectContaining({ message: expect.stringContaining('"prepare"') as string }),
    ]);
    expect(missingPermanentKeys([checked, checked], renamed)).toHaveLength(1);
  });

  it('allows other keys to change', () => {
    expect(missingPermanentKeys([checked], definition(serial(step('prepare'))))).toEqual([]);
    expect(missingPermanentKeys([renamed], checked)).toEqual([]);
    expect(missingPermanentKeys([], renamed)).toEqual([]);
  });
});
