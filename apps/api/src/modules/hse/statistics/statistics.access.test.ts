/** When the project total may be shown to a company that does not read every company. */
import { describe, expect, it } from 'vitest';
import { totalHidesOthers } from './statistics.access.js';

const MONTH = '2027-01';
const by = (...companies: string[]) =>
  companies.map((organisationId) => ({ organisationId, month: MONTH }));

describe('the project total for a contractor', () => {
  const hides = (hours: string[], incidents: string[], ...seen: string[]) =>
    totalHidesOthers([MONTH], { hours: by(...hours), incidents: by(...incidents) }, new Set(seen));

  it('needs the hours of three companies, whoever else reported an incident', () => {
    expect(hides(['a', 'b', 'c'], [], 'a')).toBe(true);
    // A consultant's near miss adds no hours: the total less one's own is still one company's.
    expect(hides(['a', 'b'], ['consultant'], 'a')).toBe(false);
    expect(hides(['a', 'b'], ['consultant'], 'rival')).toBe(false);
  });

  it('is withheld where one company alone is hidden, in the hours or in the incidents', () => {
    expect(hides(['a', 'sub', 'b'], [], 'a', 'sub')).toBe(false);
    expect(hides(['a', 'sub', 'b'], ['consultant'], 'a', 'sub')).toBe(false);
    expect(hides(['a', 'b', 'c'], ['consultant'], 'a', 'b', 'c')).toBe(false);
    expect(hides(['a', 'b', 'c'], ['b'], 'a')).toBe(true);
  });

  it('is withheld when any month of the period fails', () => {
    const hours = by('a', 'b', 'c');
    const seen = new Set(['a']);
    expect(totalHidesOthers([MONTH, '2027-02'], { hours, incidents: [] }, seen)).toBe(false);
  });
});
