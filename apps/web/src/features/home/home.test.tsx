import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { OTHER_PROJECT, TEST_ORGANISATION_ID, TEST_PROJECT, testUser } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const PROJECT = `/projects/${TEST_PROJECT.projectId}`;
const WORDS = {
  en: { home: 'Home', myWork: 'My work', choose: 'Choose a project', menu: 'Main navigation' },
  ar: { home: 'الرئيسية', myWork: 'مهامي', choose: 'اختاروا مشروعًا', menu: 'التنقل الرئيسي' },
} as const;
/** Both projects in one company, so that both are offered. */
const SECOND = { ...OTHER_PROJECT, organisationId: TEST_ORGANISATION_ID };

const menu = (language: 'en' | 'ar') =>
  within(screen.getByRole('navigation', { name: WORDS[language].menu }));

describe.each(['en', 'ar'] as const)('Home, in %s', (language) => {
  const words = WORDS[language];

  it('is_the_project_of_a_person_who_has_one', async () => {
    const { router } = await renderApp({ language, path: '/' });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(PROJECT);
    });
    expect(menu(language).getByRole('link', { name: words.home })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('stays_in_the_project_from_every_page_of_it', async () => {
    const { router } = await renderApp({ language, path: `${PROJECT}/document-control` });

    const home = await screen.findByRole('link', { name: words.home });
    expect(home).toHaveAttribute('href', PROJECT);
    await userEvent.click(home);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(PROJECT);
    });
  });

  it('offers_the_choice_to_a_person_who_has_several', async () => {
    const { router } = await renderApp({
      language,
      path: '/',
      projects: [TEST_PROJECT, SECOND],
    });

    expect(await screen.findByRole('heading', { level: 1, name: words.choose })).toBeVisible();
    const page = within(screen.getByRole('main'));
    expect(page.getByRole('link', { name: new RegExp(TEST_PROJECT.name) })).toBeVisible();
    await userEvent.click(page.getByRole('link', { name: new RegExp(SECOND.name) }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${SECOND.projectId}`);
    });
  });

  it('keeps_My_work_reachable_by_its_own_entry', async () => {
    const { router } = await renderApp({ language, path: PROJECT });

    await userEvent.click(await screen.findByRole('link', { name: words.myWork }));

    expect(await screen.findByRole('heading', { level: 1, name: words.myWork })).toBeVisible();
    expect(router.state.location.pathname).toBe('/my-work');
    // And back: Home is still the project of a person who has one.
    await userEvent.click(menu(language).getByRole('link', { name: words.home }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(PROJECT);
    });
  });
});

describe('Home without any project', () => {
  it('is_My_work', async () => {
    const { router } = await renderApp({ path: '/', projects: [], user: testUser() });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/my-work');
    });
  });
});
