import { PARTY_TYPE_CATALOGUE, PARTY_TYPES } from '@pm/contracts';
import { PARTY_TYPE_NARROWING } from '@pm/policy';
import { describe, expect, it } from 'vitest';

/** A principal carries its party type, and the policy refuses a type it has no entry for. */
describe('the policy knows every party type that can sign in', () => {
  const loginTypes = PARTY_TYPES.filter((type) =>
    (PARTY_TYPE_CATALOGUE[type].accessModes as readonly string[]).includes('user'),
  );

  it.each(loginTypes)('%s, under the class of the catalogue', (type) => {
    expect(PARTY_TYPE_NARROWING[type]?.class).toBe(PARTY_TYPE_CATALOGUE[type].class);
  });
});
