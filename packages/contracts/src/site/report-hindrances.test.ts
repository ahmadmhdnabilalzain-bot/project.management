import { describe, expect, it } from 'vitest';
import { addDsrHindranceRequestSchema } from './report-hindrances.js';

const access = {
  category: 'access',
  description: 'Hoist closed to the contractor.',
  startAt: '2027-01-01T04:00:00Z',
  causeClass: 'main_contractor',
};
const weather = {
  category: 'weather',
  description: 'Sandstorm, crane stopped.',
  startAt: '2027-01-01T06:00:00Z',
  causeClass: 'neutral',
  neutralCause: 'weather',
  weatherEvent: 'sandstorm',
  hoursLost: 2.5,
};
const faults = (request: object) => {
  const parsed = addDsrHindranceRequestSchema.safeParse(request);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
};

describe('a hindrance', () => {
  it('takes the shortest form and a weather stoppage', () => {
    expect([faults(access), faults(weather)]).toEqual([[], []]);
  });

  it.each([
    ['ends before it starts', { ...access, endAt: '2027-01-01T03:59:00Z' }, 'endAt'],
    ['a neutral cause unnamed', { ...access, causeClass: 'neutral' }, 'neutralCause'],
    ['a neutral name on another cause', { ...access, neutralCause: 'other' }, 'neutralCause'],
    ['an authority of no kind', { ...access, causeClass: 'authority' }, 'causeAuthorityKind'],
    ['a kind on another cause', { ...access, causeAuthorityKind: 'utility' }, 'causeAuthorityKind'],
    ['an authority hindrance blamed elsewhere', { ...access, category: 'authority' }, 'causeClass'],
    ['weather with no event', { ...weather, weatherEvent: null }, 'weatherEvent'],
    ['weather with no hours', { ...weather, hoursLost: null }, 'hoursLost'],
    ['weather as force majeure', { ...weather, neutralCause: 'force_majeure' }, 'neutralCause'],
    ['more hours than a day', { ...access, hoursLost: 24.1 }, 'hoursLost'],
    ['an amount in the words', { ...access, description: 'Costs AED 5,000.' }, 'description'],
    ['a trade named twice', { ...access, tradeCodes: ['mason', 'mason'] }, 'tradeCodes'],
  ])('is refused when it %s', (_what, request, path) => {
    expect(faults(request)).toContain(path);
  });
});
