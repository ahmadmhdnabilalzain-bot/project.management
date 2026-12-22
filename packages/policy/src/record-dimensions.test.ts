import { describe, expect, it } from 'vitest';
import { DISCIPLINE, LOCATION, assignment, principal, resource, run } from './fixtures.js';
import { RECORD_DIMENSIONS } from './record-dimensions.js';

const engineer = principal([assignment('resident_engineer')], 'consultant');
const view = (record: Parameters<typeof resource>[0]) =>
  run(engineer, 'dsr:view', resource(record)).effect;
const bare = { discipline: undefined, locationPath: undefined };

describe('record types without a discipline or a location', () => {
  it('are exactly these, each with its reason: a new one needs a review', () => {
    expect(RECORD_DIMENSIONS).toEqual({
      weather_observation: {
        discipline: { none: 'Weather is observed for the site, not for a trade.' },
        location: { none: 'Weather is observed for the whole site.' },
      },
    });
  });

  it('can be read by a role limited to a discipline and an area', () => {
    expect(view({ ...bare, recordType: 'weather_observation' })).toBe('allow');
  });

  it.each([
    ['names no type', {}],
    ['names a type nobody declared', { recordType: 'daily_report' as never }],
  ])('is refused when the record %s', (_label, record) => {
    expect(view({ ...bare, ...record })).toBe('deny');
  });

  it.each([
    ['an empty discipline', { discipline: '', locationPath: undefined }],
    ['an empty location', { discipline: undefined, locationPath: '' }],
    ['another discipline', { discipline: 'OTHER', locationPath: LOCATION }],
    ['another location', { discipline: DISCIPLINE, locationPath: '/site/b2' }],
  ])('still applies the limit to %s', (_label, record) => {
    expect(view({ ...record, recordType: 'weather_observation' })).toBe('deny');
  });

  it('never lifts the tenant, party or organisation limits', () => {
    const weather = { ...bare, recordType: 'weather_observation' as const };
    const other = principal([assignment('foreman')], 'contractor');

    expect(view({ ...weather, tenantId: 'another-tenant' })).toBe('deny');
    expect(run(other, 'dsr:view', resource({ ...weather, ownerOrgId: 'org-other' })).effect).toBe(
      'deny',
    );
  });
});
