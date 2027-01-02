import { describe, expect, it } from 'vitest';
import {
  addDsrVisitorRequestSchema,
  updateDsrVisitorRequestSchema,
  visitorFault,
} from './report-visitors.js';

const VISITOR = {
  visitorOrganisation: 'Civil Defence',
  partyClass: 'authority',
  headcount: 2,
  purpose: 'Check of the temporary fire points.',
  timeIn: '2027-01-02T06:00:00.000Z',
};

const accepts = (wrong: object) =>
  addDsrVisitorRequestSchema.safeParse({ ...VISITOR, ...wrong }).success;

describe('a visitor of the day', () => {
  it('needs no time of leaving and no record of the company', () => {
    expect(addDsrVisitorRequestSchema.parse(VISITOR)).toMatchObject({
      timeOut: null,
      visitorOrgId: null,
      lang: 'en',
    });
  });

  it.each([
    ['nobody', { headcount: 0 }],
    ['more people than a visit holds', { headcount: 1001 }],
    ['half a person', { headcount: 1.5 }],
    ['a class that is none', { partyClass: 'guest' }],
    ['no company', { visitorOrganisation: '  ' }],
    ['no purpose', { purpose: '' }],
    ['an amount of money', { purpose: 'Collect AED 900.' }],
    ['a name of a person', { name: 'Somebody' }],
  ])('is refused with %s', (_what, wrong) => {
    expect(accepts(wrong)).toBe(false);
  });

  it('is rewritten without a replay id', () => {
    const request = { ...VISITOR, clientId: '3f0e4f0e-8d4e-4b4e-9d57-1f0b0a4e9c11' };

    expect(updateDsrVisitorRequestSchema.safeParse(request).success).toBe(false);
  });

  it('does not leave before arriving, however the instant is written', () => {
    const at = (timeOut: string | null) => visitorFault({ timeIn: VISITOR.timeIn, timeOut });

    expect(at('2027-01-02T05:59:00Z')).toMatchObject({ field: 'timeOut' });
    expect([at('2027-01-02T06:00:00Z'), at(null)]).toEqual([null, null]);
  });
});
