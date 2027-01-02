import { describe, expect, it } from 'vitest';
import { programme } from '../../test/fake-programme';
import { matchingActivities, OPTIONS_SHOWN } from './activity-search';

const [template] = programme().activities;
if (template === undefined) throw new Error('No activity.');
const many = Array.from({ length: 3000 }, (_, i) => ({
  ...template,
  id: `id-${i}`,
  code: `A${i}`,
  nameEn: `Work ${i}`,
  nameAr: i === 2999 ? 'الأساسات' : null,
}));

describe('matchingActivities', () => {
  it('offers_only_a_few_of_thousands_and_says_how_many_match', () => {
    const { shown, count } = matchingActivities(many, '', '');
    expect(shown).toHaveLength(OPTIONS_SHOWN);
    expect(count).toBe(3000);
  });

  it.each(['a2999', 'WORK 2999', 'الأساسات'])('finds_by_%s', (text) => {
    expect(matchingActivities(many, text, '').shown.map((a) => a.id)).toEqual(['id-2999']);
  });

  it('keeps_the_chosen_one_whatever_is_typed', () => {
    const { shown, count } = matchingActivities(many, 'a2999', 'id-7');
    expect(shown.map((a) => a.id)).toEqual(['id-7', 'id-2999']);
    expect(count).toBe(1);
  });
});
