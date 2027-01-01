import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TEST_PROJECT, testUser } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';
import { wasJustSentToSignIn } from '../auth/redirect-guard';

const CHOICE_KEY = 'pm.portal-choice';
const otherProject = { ...TEST_PROJECT, projectId: '0190c7a1-0000-7000-8000-0000000000f2' };

describe('the sign-in page', () => {
  it('asks_for_the_party_first', async () => {
    const { assign } = await renderApp({ path: '/sign-in', user: null });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Who are you signing in as?' }),
    ).toBeInTheDocument();
    for (const name of [/^Client/, /^Consultant/, /^Main contractor/]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(assign).not.toHaveBeenCalled();
  });

  it('keeps_the_choice_in_the_browser_and_sends_an_ordinary_return_address', async () => {
    const path = '/sign-in?return_to=%2Fprojects%2Fp%3Frev%3D2';
    const { assign } = await renderApp({ path, user: null });

    await userEvent.click(await screen.findByRole('button', { name: /^Consultant/ }));

    expect(assign).toHaveBeenCalledExactlyOnceWith(
      '/api/auth/login?return_to=%2Fprojects%2Fp%3Frev%3D2',
    );
    expect(window.sessionStorage.getItem(CHOICE_KEY)).toBe('consultant');
    // Coming back without a session must now be read as a loop, not as a new visit.
    expect(wasJustSentToSignIn(window.sessionStorage, Date.now())).toBe(true);
  });

  it('never_returns_to_another_site', async () => {
    const path = '/sign-in?return_to=%2F%2Fevil.example';
    const { assign } = await renderApp({ path, user: null });

    await userEvent.click(await screen.findByRole('button', { name: /^Client/ }));

    expect(assign).toHaveBeenCalledWith('/api/auth/login?return_to=%2F');
  });

  it('is_where_a_visitor_without_a_session_lands_with_the_page_they_asked_for', async () => {
    const { assign, router } = await renderApp({ user: null, path: '/status?tab=a' });

    await screen.findByRole('heading', { level: 1, name: 'Who are you signing in as?' });
    expect(router.state.location.href).toBe('/sign-in?return_to=%2Fstatus%3Ftab%3Da');
    expect(assign).not.toHaveBeenCalled();
  });

  it('reads_in_arabic', async () => {
    await renderApp({ path: '/sign-in', language: 'ar', user: null });

    expect(await screen.findByRole('button', { name: /^الاستشاري/ })).toBeInTheDocument();
  });
});

describe('after signing in with a party picked', () => {
  const notice = () => screen.queryByText(/You picked/);

  it('says_so_when_the_account_belongs_to_another_portal', async () => {
    window.sessionStorage.setItem(CHOICE_KEY, 'client');

    await renderApp({ user: testUser(), projects: [TEST_PROJECT] });

    expect(await screen.findByText(/You picked/)).toHaveTextContent(
      'You picked the Client portal. Your account belongs to the Main contractor portal, so that is what you see.',
    );
    expect(window.sessionStorage.getItem(CHOICE_KEY)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(notice()).not.toBeInTheDocument();
  });

  it('says_nothing_when_one_of_the_projects_is_in_the_picked_portal', async () => {
    window.sessionStorage.setItem(CHOICE_KEY, 'consultant');

    await renderApp({
      path: '/my-work',
      user: testUser(),
      projects: [TEST_PROJECT, { ...otherProject, partyType: 'supervision_consultant' }],
    });

    await waitFor(() => {
      expect(window.sessionStorage.getItem(CHOICE_KEY)).toBeNull();
    });
    expect(notice()).not.toBeInTheDocument();
  });

  it('says_nothing_to_a_party_that_has_no_portal_of_its_own', async () => {
    window.sessionStorage.setItem(CHOICE_KEY, 'client');

    await renderApp({
      path: '/my-work',
      user: testUser(),
      projects: [{ ...TEST_PROJECT, partyType: 'testing_lab' }],
    });

    await waitFor(() => {
      expect(window.sessionStorage.getItem(CHOICE_KEY)).toBeNull();
    });
    expect(notice()).not.toBeInTheDocument();
  });

  it('ignores_a_stored_value_that_is_not_a_portal', async () => {
    window.sessionStorage.setItem(CHOICE_KEY, '<img src=x>');

    await renderApp({ path: '/my-work', user: testUser(), projects: [TEST_PROJECT] });

    // Forgotten only once the projects are known: by then a notice would be on the screen.
    await waitFor(() => {
      expect(window.sessionStorage.getItem(CHOICE_KEY)).toBeNull();
    });
    expect(notice()).not.toBeInTheDocument();
  });
});
