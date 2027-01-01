import * as contracts from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import * as schema from './tenancy-enums.js';

describe('tenancy enum lists', () => {
  it.each([
    ['PARTY_TYPES', schema.PARTY_TYPES, contracts.PARTY_TYPES],
    ['PARTY_CLASSES', schema.PARTY_CLASSES, contracts.PARTY_CLASSES],
    ['PARTY_TIERS', schema.PARTY_TIERS, contracts.PARTY_TIERS],
    ['ACCESS_MODES', schema.ACCESS_MODES, contracts.ACCESS_MODES],
    ['DESIGN_SPECIALISMS', schema.DESIGN_SPECIALISMS, contracts.DESIGN_SPECIALISMS],
    ['TRADE_SPECIALISMS', schema.TRADE_SPECIALISMS, contracts.TRADE_SPECIALISMS],
    ['SPECIALISMS', schema.SPECIALISMS, contracts.SPECIALISMS],
    ['AUTHORITY_KINDS', schema.AUTHORITY_KINDS, contracts.AUTHORITY_KINDS],
    ['PARTICIPANT_STATUSES', schema.PARTICIPANT_STATUSES, contracts.PARTICIPANT_STATUSES],
    ['MEMBERSHIP_STATUSES', schema.MEMBERSHIP_STATUSES, contracts.MEMBERSHIP_STATUSES],
    ['MFA_STATUSES', schema.MFA_STATUSES, contracts.MFA_STATUSES],
    ['LOCALES', schema.LOCALES, contracts.LOCALES],
    ['EMIRATES', schema.EMIRATES, contracts.EMIRATES],
    ['HOST_PARTY_TYPES', schema.HOST_PARTY_TYPES, contracts.HOST_PARTY_TYPES],
  ])('%s: database CHECK values equal the contract values', (_name, inSchema, inContracts) => {
    expect([...inSchema]).toEqual([...inContracts]);
  });
});

describe('party catalogue tables behind the generated columns', () => {
  it('derives the same class for every type as the contract catalogue (R-55)', () => {
    for (const type of contracts.PARTY_TYPES) {
      expect(schema.PARTY_TYPE_CLASS[type], type).toBe(contracts.partyClassOf(type));
    }
    expect(Object.keys(schema.PARTY_TYPE_CLASS)).toHaveLength(contracts.PARTY_TYPES.length);
  });

  it('derives the same tier for every type as the contract catalogue', () => {
    for (const type of contracts.PARTY_TYPES) {
      expect(schema.PARTY_TYPE_TIER[type], type).toBe(contracts.partyTierOf(type));
    }
    expect(Object.keys(schema.PARTY_TYPE_TIER)).toHaveLength(contracts.PARTY_TYPES.length);
  });

  it('splits the types into record-only, either-mode and user-only exactly as the contract does', () => {
    const modesOf = (type: contracts.PartyType): string =>
      contracts.PARTY_TYPE_CATALOGUE[type].accessModes.join('+');
    const sorted = (list: readonly string[]): string[] => [...list].sort();
    expect(sorted(schema.RECORD_ONLY_TYPES)).toEqual(
      sorted(contracts.PARTY_TYPES.filter((type) => modesOf(type) === 'record_only')),
    );
    expect(sorted(schema.EITHER_MODE_TYPES)).toEqual(
      sorted(contracts.PARTY_TYPES.filter((type) => modesOf(type) === 'user+record_only')),
    );
    expect(sorted(schema.USER_ONLY_TYPES)).toEqual(
      sorted(contracts.PARTY_TYPES.filter((type) => modesOf(type) === 'user')),
    );
  });
});
