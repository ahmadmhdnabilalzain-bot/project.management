/** The systems pages in the real app, on the example data, for each party. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { physicalDirectionClasses, seriousViolations } from '../../../test/axe';
import { TEST_PROJECT } from '../../../test/fake-api';
import { renderApp } from '../../../test/render-app';

vi.mock('virtual:showcase', () => import('../shell'));

const base = `/projects/${TEST_PROJECT.projectId}/preview/systems/systems`;
const as = (partyType: string) => [{ ...TEST_PROJECT, partyType }];
const consultant = as('lead_consultant');
const developer = as('developer');

const title = (name: string) => screen.findByRole('heading', { level: 1, name }, { timeout: 5000 });

describe('the list of systems', () => {
  it('puts_what_waits_for_the_consultant_first', async () => {
    await renderApp({ path: base, projects: consultant });

    await title('Systems');
    const [, first] = within(screen.getByRole('table', { name: 'Systems' })).getAllByRole('row');
    expect(first).toHaveTextContent('Consultant (you)');
    expect(screen.getByText('Waiting for you')).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toContain('Systems');
    });
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  }, 30_000);

  it('puts_the_maker_deviation_first_for_the_developer', async () => {
    await renderApp({ path: base, projects: developer });

    await title('Systems');
    const [, first] = within(screen.getByRole('table', { name: 'Systems' })).getAllByRole('row');
    expect(first).toHaveTextContent('Developer (you)');
  });
});

describe('the page of one system', () => {
  const fire = `${base}/sys-fire-alarm`;

  it('shows_specified_beside_offered_with_what_needs_attention_first', async () => {
    await renderApp({ path: fire, projects: consultant });

    const table = await screen.findByRole('table', { name: 'Specified and offered' });
    const [, first] = within(table).getAllByRole('row');
    expect(first).toHaveTextContent(/Missing|Deviates|To be judged/);
    expect(within(table).getAllByText('Resolved').length).toBeGreaterThan(0);
    expect(screen.getByRole('table', { name: 'Course of the review' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Comparison sheet' })).toHaveAttribute(
      'href',
      `${fire}/sheet`,
    );
    expect(await seriousViolations()).toEqual([]);
    expect(physicalDirectionClasses(document.body)).toEqual([]);
  });

  it('filters_the_clauses_and_keeps_the_choice_in_the_address', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp({ path: fire, projects: consultant });
    const table = await screen.findByRole('table', { name: 'Specified and offered' });
    const all = within(table).getAllByRole('row').length;

    await user.selectOptions(screen.getByRole('combobox', { name: 'Show clauses' }), 'attention');

    expect(within(table).getAllByRole('row').length).toBeLessThan(all);
    expect(router.state.location.search).toMatchObject({ show: 'attention' });
  });

  it('shows_the_earlier_round_when_it_is_chosen', async () => {
    const user = userEvent.setup();
    const { router } = await renderApp({ path: fire, projects: consultant });
    const chooser = await screen.findByRole('combobox', { name: 'Submission shown' });
    const [, earlier] = within(chooser).getAllByRole('option');

    if (!earlier) throw new Error('the fire alarm has an earlier round');
    await user.selectOptions(chooser, earlier);

    expect(router.state.location.search).toHaveProperty('round');
    expect(screen.getByRole('table', { name: 'Specified and offered' })).not.toHaveTextContent(
      'Resolved',
    );
  });

  it('shows_the_maker_outside_the_list_and_the_developers_pending_decision', async () => {
    await renderApp({ path: `${base}/sys-water-pumps`, projects: developer });

    expect(await screen.findByText('Equal proposed')).toBeInTheDocument();
    expect(screen.getByText("Waiting for the developer's decision")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /accept|refuse|approve/i })).toBeNull();
  });

  it('opens_the_drawing_of_a_system_in_the_register', async () => {
    await renderApp({ path: fire, projects: consultant });

    expect(await screen.findByRole('link', { name: 'ELV-FA-301' })).toHaveAttribute(
      'href',
      `/projects/${TEST_PROJECT.projectId}/document-control?q=ELV-FA-301`,
    );
  });

  it('shows_the_requirements_of_a_system_nobody_has_submitted', async () => {
    await renderApp({ path: `${base}/sys-bms`, projects: consultant });

    expect(await screen.findByRole('table', { name: 'Specified at design' })).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Course of the review' })).toBeNull();
    expect(await seriousViolations()).toEqual([]);
  });

  it('shows_no_money_to_the_developer_or_the_consultant', async () => {
    for (const projects of [developer, consultant]) {
      const view = await renderApp({ path: fire, projects });
      await screen.findByRole('table', { name: 'Specified and offered' });
      expect(document.body.textContent).not.toMatch(/AED|price|amount/i);
      view.unmount();
    }
  });

  it('prints_as_a_sheet_that_says_it_is_an_example', async () => {
    await renderApp({ path: `${fire}/sheet`, projects: consultant });

    const sheet = await screen.findByRole('article');
    expect(sheet).toHaveTextContent('This sheet is not a signed or approved record.');
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('reads_in_arabic_from_right_to_left', async () => {
    await renderApp({ path: fire, projects: consultant, language: 'ar' });

    expect(await screen.findByRole('table', { name: 'المحدد والمعروض' })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('every system of the example', () => {
  it('has_the_two_languages_for_the_same_words', async () => {
    const { systemsStrings } = await import('./locales');
    const keys = (value: object, at = ''): string[] =>
      Object.entries(value).flatMap(([key, child]) =>
        typeof child === 'object' && child !== null
          ? keys(child as object, `${at}${key}.`)
          : [`${at}${key}`],
      );

    expect(keys(systemsStrings.ar).sort()).toEqual(keys(systemsStrings.en).sort());
  });
});
