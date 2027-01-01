import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { projectQueryKeys } from '../../api/query-keys';
import { forgetUnsent } from '../../api/unsent-work';
import { refusal } from '../../test/fake-api';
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
    await waitFor(() => {
      expect(menu(language).getByRole('link', { name: words.home })).toHaveAttribute(
        'aria-current',
        'page',
      );
    });
  });

  it('stays_in_the_project_from_every_page_of_it', async () => {
    const { router } = await renderApp({ language, path: `${PROJECT}/document-control` });

    const home = await screen.findByRole('link', { name: words.home });
    await waitFor(() => {
      expect(home).toHaveAttribute('href', PROJECT);
    });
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

const UNKNOWN = '/projects/0190c7a1-0000-7000-8000-0000000000ff';
const down = () => refusal(503, 'SERVICE_UNAVAILABLE', 'listSessionProjects');

describe('Home when the address or the server is wrong', () => {
  it('does_not_lead_to_a_project_the_server_has_not_confirmed', async () => {
    await renderApp({ path: UNKNOWN });

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(menu('en').getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    const back = within(screen.getByRole('main')).getByRole('link', { name: 'Go to Home' });
    expect(back).toHaveAttribute('href', '/');
  });

  it('can_be_tried_again_when_the_project_list_fails', async () => {
    const { router, api } = await renderApp({ path: '/', listFailure: down() });

    const retry = await screen.findByRole('button', { name: 'Try again' });
    api.state.listFailure = undefined;
    await userEvent.click(retry);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(PROJECT);
    });
  });

  it('keeps_leading_on_from_the_list_it_already_has', async () => {
    const { router, api, queryClient } = await renderApp({ path: '/my-work' });
    await screen.findByRole('heading', { level: 1, name: 'My work' });
    await waitFor(() => {
      expect(queryClient.getQueriesData({ queryKey: ['projects'] })).not.toHaveLength(0);
    });
    api.state.listFailure = down();
    await queryClient.invalidateQueries({ queryKey: ['projects'] });

    await userEvent.click(menu('en').getByRole('link', { name: 'Home' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(PROJECT);
    });
  });
});

describe('Home after a project was open in this tab', () => {
  const both = [TEST_PROJECT, SECOND];

  async function goHomeFromMyWork() {
    const app = await renderApp({ path: `/projects/${SECOND.projectId}`, projects: both });
    await screen.findByRole('heading', { level: 1, name: SECOND.name });
    await userEvent.click(menu('en').getByRole('link', { name: 'My work' }));
    await screen.findByRole('heading', { level: 1, name: 'My work' });
    return app;
  }

  it('is_the_project_that_was_open_last', async () => {
    const { router } = await goHomeFromMyWork();

    await userEvent.click(menu('en').getByRole('link', { name: 'Home' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${SECOND.projectId}`);
    });
  });

  it('is_the_choice_when_the_server_no_longer_lists_it', async () => {
    const { api, queryClient } = await goHomeFromMyWork();
    api.state.projects = [
      TEST_PROJECT,
      { ...SECOND, projectId: OTHER_PROJECT.projectId.replace(/.$/, 'e') },
    ];
    await queryClient.invalidateQueries({ queryKey: ['projects'] });

    await userEvent.click(menu('en').getByRole('link', { name: 'Home' }));

    expect(await screen.findByRole('heading', { name: 'Choose a project' })).toBeInTheDocument();
  });

  it('is_forgotten_at_sign_out', async () => {
    const { router } = await goHomeFromMyWork();

    forgetUnsent();
    await userEvent.click(menu('en').getByRole('link', { name: 'Home' }));

    expect(await screen.findByRole('heading', { name: 'Choose a project' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
  });
});

describe('Home after a project was lost', () => {
  async function loseTheOpenProject() {
    const app = await renderApp({ path: PROJECT, user: testUser() });
    await screen.findByRole('heading', { level: 1, name: TEST_PROJECT.name });
    app.api.state.projectFailure = refusal(404, 'NOT_FOUND', 'getSessionProject');
    return app;
  }
  // Only the project itself is read again, as when the person returns to its page.
  const readProjectAgain = (app: Awaited<ReturnType<typeof renderApp>>) =>
    app.queryClient.invalidateQueries({
      queryKey: projectQueryKeys.detail(testUser(), TEST_PROJECT.projectId),
    });

  it('reads_the_list_anew_and_does_not_lead_back_to_it', async () => {
    const app = await loseTheOpenProject();
    app.api.state.projects = [];
    await readProjectAgain(app);
    await screen.findByRole('heading', { name: 'Page not found' });

    await userEvent.click(menu('en').getByRole('link', { name: 'Home' }));

    await waitFor(() => {
      expect(app.router.state.location.pathname).toBe('/my-work');
    });
  });

  it('does_not_lead_on_while_the_list_is_being_read', async () => {
    const app = await loseTheOpenProject();
    app.api.state.listPending = true;
    void readProjectAgain(app);
    await screen.findByRole('heading', { name: 'Page not found' });

    await userEvent.click(menu('en').getByRole('link', { name: 'Home' }));

    expect(app.router.state.location.pathname).toBe('/');
  });
});

describe('Home for the next person in the tab', () => {
  const both = [TEST_PROJECT, SECOND];
  const next = testUser({ identityId: '0190c7a1-0000-7000-8000-0000000000b2' });

  async function leaveAProjectOpenAndSignInAs(user: ReturnType<typeof testUser>) {
    await renderApp({ path: `/projects/${SECOND.projectId}`, projects: both, user: testUser() });
    await screen.findByRole('heading', { level: 1, name: SECOND.name });
    // The session ends without a sign-out: the tab and what it holds stay.
    cleanup();
    return renderApp({ path: '/', projects: both, user });
  }

  it('offers_the_choice_to_another_person', async () => {
    await leaveAProjectOpenAndSignInAs(next);

    expect(await screen.findByRole('heading', { name: 'Choose a project' })).toBeInTheDocument();
  });

  it('leads_the_same_person_back', async () => {
    const { router } = await leaveAProjectOpenAndSignInAs(testUser());

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${SECOND.projectId}`);
    });
  });
});
