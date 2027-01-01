/** What is compared with what, on which days, and what a narrow screen shows. */
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import seed from 'demo-seed:31-provisional-systems.yaml';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';
import { asDate, dayFrom, resolveSeed } from '../seed';
import { onWorkingDays } from './calendar';
import type { SpecifiedSystem } from './data';
import { earlierOf, roundsOf } from './model';

vi.mock('virtual:showcase', () => import('../shell'));

const base = `/projects/${TEST_PROJECT.projectId}/preview/systems/systems`;
const consultant = [{ ...TEST_PROJECT, partyType: 'lead_consultant' }];

const systemsOn = (today: string): readonly SpecifiedSystem[] =>
  (resolveSeed(seed, today, (day) => day) as { provisional_systems: SpecifiedSystem[] })
    .provisional_systems;

describe('the days of the review', () => {
  // Seven opening days, and one whose offsets reach a 1 January.
  const openings = [0, 1, 2, 3, 4, 5, 6].map((offset) => dayFrom('2026-12-23', offset));

  it.each(openings)('are_never_a_saturday_a_sunday_or_new_year_when_opened_on_%s', (today) => {
    const dates = onWorkingDays(systemsOn(today), today).flatMap((system) => [
      system.needed_by_date,
      ...system.submissions.flatMap((submission) => [
        submission.required_on_site_date,
        ...submission.revisions.flatMap((revision) => [
          revision.submitted_date,
          revision.review_due_date,
          revision.reviewed_date,
          revision.stamped_date,
          revision.resubmission_due_date,
          revision.deviation?.raised_date,
        ]),
      ]),
    ]);
    const offDays = dates
      .filter((date): date is string => date !== undefined)
      .filter((date) => [0, 6].includes(asDate(date).getUTCDay()) || date.endsWith('-01-01'));

    expect(offDays).toEqual([]);
  });
});

describe('the rounds of one system', () => {
  it('compares_only_rounds_of_one_submittal_number', () => {
    const waterproofing = systemsOn('2026-12-23').find((s) => s.id === 'sys-waterproofing');
    if (!waterproofing) throw new Error('the example has the waterproofing');
    const rounds = roundsOf(waterproofing);

    expect(rounds).toHaveLength(2);
    expect(earlierOf(rounds, 1)).toBeUndefined();
  });

  it('says_another_product_and_calls_nothing_resolved', async () => {
    await renderApp({ path: `${base}/sys-waterproofing`, projects: consultant });

    const table = await screen.findByRole('table', { name: 'Specified and offered' });
    expect(screen.getByText(/Another product than SUB-LH-MAS-003/)).toBeInTheDocument();
    expect(table).not.toHaveTextContent(/Resolved|Comment on revision/);
    expect(screen.getByRole('table', { name: 'Course of the review' })).toHaveTextContent(
      'Another product',
    );
  }, 30_000);
});

describe('on a narrow screen', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const narrow = () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width: 1179px'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  };
  const headers = (name: string) =>
    within(screen.getByRole('table', { name }))
      .getAllByRole('columnheader')
      .map((header) => header.textContent);

  it('puts_the_second_facts_under_the_first_on_the_page_of_a_system', async () => {
    narrow();
    await renderApp({ path: `${base}/sys-fire-alarm`, projects: consultant });
    await screen.findByRole('table', { name: 'Specified and offered' });

    expect(headers('Specified and offered')).toHaveLength(3);
    expect(headers('Course of the review')).toHaveLength(4);
    expect(screen.getByRole('table', { name: 'Specified and offered' })).toHaveTextContent(
      'Resolved',
    );
  }, 30_000);

  it('shows_the_list_in_three_columns', async () => {
    narrow();
    await renderApp({ path: base, projects: consultant });
    await screen.findByRole('table', { name: 'Systems' });

    expect(headers('Systems')).toHaveLength(3);
  }, 30_000);
});
