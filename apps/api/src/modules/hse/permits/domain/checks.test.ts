import { PTW_TYPE_KEYS, PTW_TYPES, type PtwTypeKey } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { evaluatePermitChecks, type PermitFacts } from './checks.js';

const NOW = new Date('2099-03-01T06:00:00.000Z');
const LIMITS = {
  'gas.oxygen.min': 19.5,
  'gas.oxygen.max': 23.5,
  'gas.flammable.max': 5,
  'gas.hydrogen_sulphide.max': 10,
  'gas.carbon_monoxide.max': 30,
  'gas.max_age_minutes': 60,
} as const;
const GAS = (['oxygen', 'flammable', 'hydrogen_sulphide', 'carbon_monoxide'] as const).map(
  (kind) => ({ kind, value: kind === 'oxygen' ? 20.9 : 0, withinLimit: true, takenAt: NOW }),
);

const complete: PermitFacts = {
  team: [
    { role: 'team' },
    { role: 'fire_watch' },
    { role: 'standby' },
    { role: 'rigger' },
    { role: 'signaller' },
  ],
  inductionAttested: true,
  files: new Set([
    'rams',
    'rescue_plan',
    'rigging_plan',
    'excavation_plan',
    'fall_protection_plan',
    'isolation_certificate',
  ]),
  readings: [
    ...GAS,
    { kind: 'isolation_confirmed', value: null, withinLimit: true, takenAt: NOW },
    { kind: 'hot_work_area_cleared', value: null, withinLimit: true, takenAt: NOW },
  ],
  limits: LIMITS,
  unacknowledgedConflicts: 0,
  confirmedSince: null,
};

const results = (type: PtwTypeKey, facts: Partial<PermitFacts> = {}) =>
  evaluatePermitChecks(PTW_TYPES[type], { ...complete, ...facts }, NOW);
const failed = (type: PtwTypeKey, facts: Partial<PermitFacts>) =>
  Object.fromEntries(
    results(type, facts)
      .filter((result) => !result.passed)
      .map((result) => [result.key, result.detail]),
  );

describe('evaluatePermitChecks', () => {
  it.each(PTW_TYPE_KEYS)('passes a complete %s request on every key of its type', (type) => {
    expect(results(type).map((result) => result.key)).toEqual(PTW_TYPES[type].checks);
    expect(results(type).filter((result) => !result.passed)).toEqual([]);
  });

  it('says a team passed on the declaration, never as verified', () => {
    expect(results('hot_works')).toContainEqual({
      key: 'team_listed',
      passed: true,
      detail: 'induction_attested',
    });
  });

  it('refuses an empty team and a team nobody declared inducted', () => {
    expect(failed('hot_works', { team: [] })).toMatchObject({ team_listed: 'team_empty' });
    expect(failed('hot_works', { inductionAttested: false })).toEqual({
      team_listed: 'induction_invalid',
    });
  });

  it('needs the method statement on every type', () => {
    for (const type of PTW_TYPE_KEYS) {
      expect(failed(type, { files: new Set() })).toMatchObject({
        rams_attached: 'attachment_missing',
      });
    }
  });

  it('needs the fire watch and the cleared area for hot works', () => {
    expect(failed('hot_works', { team: [{ role: 'team' }] })).toEqual({
      hot_work_area_cleared: 'role_missing',
    });
    expect(failed('hot_works', { readings: [] })).toEqual({
      hot_work_area_cleared: 'reading_missing',
    });
  });

  it('fails a gas test closed without a limit, without a reading, on age and on value', () => {
    const gas = (facts: Partial<PermitFacts>) =>
      failed('confined_space', facts)['gas_test_within_limit'];
    expect(gas({ limits: {} })).toBe('limit_not_configured');
    expect(gas({ limits: { ...LIMITS, 'gas.max_age_minutes': undefined } })).toBe(
      'limit_not_configured',
    );
    expect(gas({ readings: GAS.slice(1) })).toBe('reading_missing');
    expect(gas({ readings: GAS.map((r) => ({ ...r, withinLimit: false })) })).toBe(
      'reading_over_limit',
    );
    const at = (minutes: number) =>
      GAS.map((r) => ({ ...r, takenAt: new Date(NOW.getTime() - minutes * 60_000) }));
    expect(gas({ readings: at(60) })).toBeUndefined();
    expect(gas({ readings: at(61) })).toBe('reading_stale');
  });

  it('judges the latest reading of each gas only', () => {
    const later = {
      kind: 'oxygen',
      value: 15,
      withinLimit: false,
      takenAt: new Date(NOW.getTime() + 1),
    } as const;
    expect(failed('confined_space', { readings: [...GAS, later] })).toEqual({
      gas_test_within_limit: 'reading_over_limit',
    });
  });

  it.each([
    ['confined_space', 'rescue_plan', 'rescue_plan_attached'],
    ['lifting', 'rigging_plan', 'rigging_plan_attached'],
    ['deep_excavation', 'excavation_plan', 'excavation_shoring_plan'],
    ['work_at_height', 'fall_protection_plan', 'fall_protection_plan'],
    ['live_electrical', 'isolation_certificate', 'isolation_confirmed'],
  ] as const)('%s needs the %s file', (type, file, key) => {
    const files = new Set([...complete.files].filter((one) => one !== file));
    expect(failed(type, { files })).toEqual({ [key]: 'attachment_missing' });
  });

  it('needs the standby, and the rigger and the signaller', () => {
    expect(failed('confined_space', { team: [{ role: 'entrant' }] })).toEqual({
      rescue_plan_attached: 'role_missing',
    });
    expect(failed('lifting', { team: [{ role: 'rigger' }] })).toEqual({
      rigging_plan_attached: 'role_missing',
    });
  });

  it('needs the isolation to be confirmed or the energisation approved', () => {
    expect(failed('live_electrical', { readings: [] })).toEqual({
      isolation_confirmed: 'reading_missing',
    });
    const approved = {
      kind: 'energisation_approved',
      value: null,
      withinLimit: true,
      takenAt: NOW,
    } as const;
    expect(failed('live_electrical', { readings: [approved] })).toEqual({});
  });

  it('judges a gas value against the limit in force now, not only the one when it was taken', () => {
    const tighter = { ...LIMITS, 'gas.oxygen.min': 21 };
    expect(failed('confined_space', { limits: tighter })).toEqual({
      gas_test_within_limit: 'reading_over_limit',
    });
    const noValue = GAS.map((reading) => ({ ...reading, value: null }));
    expect(failed('confined_space', { readings: noValue })).toEqual({
      gas_test_within_limit: 'reading_over_limit',
    });
  });

  it('refuses a confirmation made before the current period or the last suspension', () => {
    const confirmedSince = new Date(NOW.getTime() + 1);
    expect(failed('hot_works', { confirmedSince })).toEqual({
      hot_work_area_cleared: 'reading_stale',
    });
    expect(failed('live_electrical', { confirmedSince })).toEqual({
      isolation_confirmed: 'reading_stale',
    });
    expect(failed('hot_works', { confirmedSince: NOW })).toEqual({});
  });

  it('fails while an overlap is not accepted', () => {
    expect(failed('hot_works', { unacknowledgedConflicts: 1 })).toEqual({
      no_conflict: 'conflict_unacknowledged',
    });
  });
});
