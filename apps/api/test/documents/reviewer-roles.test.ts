import { readFileSync } from 'node:fs';
import { REVIEWER_ROLE_NAMES, reviewerRoleName } from '@pm/doc-templates';
import { describe, expect, it } from 'vitest';

const screen = (locale: 'en' | 'ar'): Record<string, string> =>
  (
    JSON.parse(
      readFileSync(
        new URL(`../../../web/src/locales/${locale}/document-control.json`, import.meta.url),
        'utf8',
      ),
    ) as { submittals: { role: Record<string, string> } }
  ).submittals.role;

describe('the role a stamp prints', () => {
  it.each(['en', 'ar'] as const)('has_the_words_of_the_screens_in_%s', (locale) => {
    const stamped = Object.fromEntries(
      Object.entries(REVIEWER_ROLE_NAMES).map(([key, names]) => [key, names[locale]]),
    );
    expect(stamped).toEqual(screen(locale));
  });

  it('names_the_reviewing_role_of_a_seat_and_calls_any_other_a_reviewer', () => {
    expect(reviewerRoleName(['inspector', 'resident_engineer'], 'en')).toBe('Resident engineer');
    expect(reviewerRoleName(['inspector'], 'en')).toBe('Reviewer');
    expect(reviewerRoleName([], 'ar')).toBe('مُراجِع');
  });
});
