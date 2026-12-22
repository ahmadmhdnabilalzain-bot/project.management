/**
 * The party-type guards one at a time. Through `decide` each of them is masked by another check,
 * so a fault in one would not show there.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exceedsPartyCeiling, lacksRequiredPartyType } from './decision-rules.js';
import { principal } from './fixtures.js';
import { ROLE_GRANTS } from './generated/role-grants.js';
import { ruleKeeps } from './party-narrowing.js';

const contractor = (partyTypeId: string | undefined) =>
  principal([], 'contractor', { partyTypeId });

describe('exceedsPartyCeiling on its own', () => {
  const exceeds = (partyTypeId: string | undefined) =>
    exceedsPartyCeiling(contractor(partyTypeId), ROLE_GRANTS.site_engineer, 'rfi:view');

  it('passes a known type of the class', () => {
    expect(exceeds('main_contractor')).toBe(false);
  });

  it.each([
    ['a missing id', undefined],
    ['an unknown id', 'nope'],
    ['a type of another class', 'lead_consultant'],
  ])('refuses %s', (_label, partyTypeId) => {
    expect(exceeds(partyTypeId)).toBe(true);
  });
});

describe('an excluded permission without a type', () => {
  // A built-in host role stands outside the ceilings, so only the exclusion asks for the type.
  const lacks = (permission: 'contract:view_value' | 'rfi:view') =>
    lacksRequiredPartyType(
      principal([], 'developer', { partyTypeId: undefined, hostTenant: true }),
      ROLE_GRANTS.tenant_admin,
      permission,
    );

  it('needs the type even for a built-in host role', () => {
    expect(lacks('contract:view_value')).toBe(true);
    expect(lacks('rfi:view')).toBe(false);
  });
});

describe('a "limited to" rule', () => {
  const rule = { keep: 'only', resources: ['report'], viewOnly: ['contract'] } as const;

  it.each([
    ['report:export', true],
    ['contract:view', true],
    ['contract:view_value', false],
    ['contract:approve', false],
    ['rfi:view', false],
  ])('keeps %s: %s', (permission, kept) => {
    expect(ruleKeeps(rule, permission)).toBe(kept);
  });
});

describe('a known type with no narrowing entry', () => {
  afterEach(() => {
    vi.doUnmock('./party-narrowing.js');
    vi.resetModules();
  });

  it('is refused unless it is listed as unnarrowed', async () => {
    const unnarrowed = new Set<string>();
    vi.resetModules();
    vi.doMock('./party-narrowing.js', () => ({
      PARTY_TYPE_CLASSES: { forgotten: 'contractor' },
      PARTY_TYPE_EXCLUSIONS: {},
      PARTY_TYPE_NARROWING: {},
      UNNARROWED_PARTY_TYPES: unnarrowed,
    }));
    const rules = await import('./decision-rules.js');
    const exceeds = () =>
      rules.exceedsPartyCeiling(contractor('forgotten'), ROLE_GRANTS.site_engineer, 'rfi:view');

    expect(exceeds()).toBe(true);
    unnarrowed.add('forgotten');
    expect(exceeds()).toBe(false);
  });
});
