/**
 * The policy engine and the party catalogue each list the party types with their class. A type that
 * differs would be judged under the wrong ceiling, or get nothing at all.
 */
import { PARTY_TYPE_CATALOGUE } from '@pm/contracts';
import { PARTY_TYPE_CLASSES, PARTY_TYPE_NARROWING } from '@pm/policy';
import { describe, expect, it } from 'vitest';

describe('party types in the policy engine', () => {
  it('are the types of the catalogue, each in the same class', () => {
    const catalogue = Object.fromEntries(
      Object.entries(PARTY_TYPE_CATALOGUE).map(([type, entry]) => [type, entry.class]),
    );

    expect(PARTY_TYPE_CLASSES).toEqual(catalogue);
  });

  // These may have a login and still hold nothing: their sign-in screen must say "no access yet".
  const MAY_SIGN_IN_AND_HOLD_NOTHING = ['bonding_bank', 'insurer_broker'];

  it('leaves no type that can sign in with nothing, beyond the noted ones', () => {
    const stranded = Object.entries(PARTY_TYPE_CATALOGUE)
      .filter(([type]) => PARTY_TYPE_NARROWING[type]?.permissions.length === 0)
      .filter(([, entry]) => entry.accessModes.some((mode) => mode === 'user'))
      .map(([type]) => type);

    expect(stranded.sort()).toEqual(MAY_SIGN_IN_AND_HOLD_NOTHING);
  });
});
