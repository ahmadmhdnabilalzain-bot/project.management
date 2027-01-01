import { describe, expect, it } from 'vitest';
import { ownerRequired, type OwnerRuleInput, type OwnerRulePolicy } from './owner-rule.js';

const AUTHORITY = 1_000_000n;

const policy: OwnerRulePolicy = {
  currency: 'AED',
  engineerAuthorityMinor: AUTHORITY,
  ownerReservedCauses: ['statutory_change'],
  ownerApprovalAlways: false,
};

const base: OwnerRuleInput = {
  policy,
  cause: 'site_condition',
  pricingBasis: 'measured',
  price: { amountMinor: AUTHORITY - 1n, currency: 'AED' },
  hasCost: true,
};

const decide = (change: Partial<OwnerRuleInput>): boolean => ownerRequired({ ...base, ...change });
const priced = (amountMinor: bigint, currency = 'AED') => ({ price: { amountMinor, currency } });
const withPolicy = (change: Partial<OwnerRulePolicy>) => ({ policy: { ...policy, ...change } });

describe('when the owner has to approve a variation', () => {
  it.each<[string, Partial<OwnerRuleInput>, boolean]>([
    ['a price below the authority', {}, false],
    ['a price equal to the authority', priced(AUTHORITY), false],
    ['a price above the authority', priced(AUTHORITY + 1n), true],
    ['an omission below the authority', priced(-(AUTHORITY - 1n)), false],
    ['an omission equal to the authority', priced(-AUTHORITY), false],
    ['an omission above the authority', priced(-(AUTHORITY + 1n)), true],
    ['a price in another currency than the authority', priced(1n, 'USD'), true],
    ['a cost with no price', { price: null }, true],
    ['no cost at all', { hasCost: false, price: null }, false],
    ['a cost and no authority set', withPolicy({ engineerAuthorityMinor: null }), true],
    [
      'no cost and no authority set',
      { ...withPolicy({ engineerAuthorityMinor: null }), hasCost: false, price: null },
      false,
    ],
    [
      'an authority of zero',
      { ...withPolicy({ engineerAuthorityMinor: 0n }), ...priced(1n) },
      true,
    ],
    ['no policy at all', { policy: null }, true],
    ['no policy and no cost', { policy: null, hasCost: false, price: null }, true],
    ['the owner always approving', withPolicy({ ownerApprovalAlways: true }), true],
    ['a reserved cause', { cause: 'statutory_change' }, true],
    ['a reserved cause with no cost', { cause: 'statutory_change', hasCost: false }, true],
    ['a design change on a measured contract', { cause: 'design_change' }, false],
  ])('%s', (_name, change, expected) => {
    expect(decide(change)).toBe(expected);
  });

  /** Article 829(2): on a fixed price the owner's permission is needed, whatever the policy says. */
  it.each(['design_change', 'scope_change', 'deviation_ratified'] as const)(
    '%s on a lump-sum contract, or on one whose basis is not stated',
    (cause) => {
      for (const pricingBasis of ['lump_sum', null] as const) {
        expect(decide({ cause, pricingBasis })).toBe(true);
        expect(decide({ cause, pricingBasis, hasCost: false, price: null })).toBe(true);
      }
    },
  );

  it('leaves another cause on a lump-sum contract to the authority', () => {
    expect(decide({ pricingBasis: 'lump_sum' })).toBe(false);
  });
});
