/**
 * The policy engine and the party catalogue each list the party types with their class. A type that
 * differs would be judged under the wrong ceiling, or get nothing at all.
 */
import { PARTY_TYPE_CATALOGUE } from '@pm/contracts';
import { PARTY_TYPE_CLASSES } from '@pm/policy';
import { describe, expect, it } from 'vitest';

describe('party types in the policy engine', () => {
  it('are the types of the catalogue, each in the same class', () => {
    const catalogue = Object.fromEntries(
      Object.entries(PARTY_TYPE_CATALOGUE).map(([type, entry]) => [type, entry.class]),
    );

    expect(PARTY_TYPE_CLASSES).toEqual(catalogue);
  });
});
