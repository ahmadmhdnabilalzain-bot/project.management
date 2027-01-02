import { describe, expect, it } from 'vitest';
import { ownerRequiredForDeviation, type DeviationOwnerInput } from './owner-rule.js';

const policy = {
  currency: 'AED',
  engineerAuthorityMinor: 100n,
  ownerReservedDeviationSeverities: [],
  ownerApprovalAlways: false,
} as const;

/** The one case the consultant decides alone; each row changes one thing. */
const alone: DeviationOwnerInput = {
  policy,
  sourceKind: 'substitution_request',
  severity: 'minor',
  affectsAuthorityApproval: false,
  hasCost: false,
  costImpact: null,
};
const priced = (amountMinor: bigint, currency = 'AED') => ({
  hasCost: true,
  costImpact: { amountMinor, currency },
});

describe('who decides a deviation', () => {
  it('leaves a minor one without cost or authority effect to the consultant', () => {
    expect(ownerRequiredForDeviation(alone)).toBe(false);
  });

  const toOwner: [string, Partial<DeviationOwnerInput>][] = [
    ['there is no policy', { policy: null }],
    ['the policy says always', { policy: { ...policy, ownerApprovalAlways: true } }],
    ['it is critical', { severity: 'critical' }],
    [
      'the contract reserves its severity',
      { severity: 'major', policy: { ...policy, ownerReservedDeviationSeverities: ['major'] } },
    ],
    ['an authority approved what it departs from', { affectsAuthorityApproval: true }],
    ['it is value engineering', { sourceKind: 'value_engineering' }],
    ['the cost is above the authority', priced(101n)],
    ['a saving is above the authority', priced(-101n)],
    ['the cost is in another currency', priced(1n, 'USD')],
    ['the cost cannot be read', { hasCost: true }],
    [
      'no authority amount is set',
      { ...priced(1n), policy: { ...policy, engineerAuthorityMinor: null } },
    ],
  ];
  it.each(toOwner)('asks the owner when %s', (_, change) => {
    expect(ownerRequiredForDeviation({ ...alone, ...change })).toBe(true);
  });

  it.each([100n, -100n, 0n])('stays with the consultant at %s, within the authority', (amount) => {
    expect(ownerRequiredForDeviation({ ...alone, ...priced(amount) })).toBe(false);
  });

  it('does not reserve a severity the contract did not name', () => {
    const major = { ...policy, ownerReservedDeviationSeverities: ['minor'] } as const;
    expect(ownerRequiredForDeviation({ ...alone, severity: 'major', policy: major })).toBe(false);
  });
});
