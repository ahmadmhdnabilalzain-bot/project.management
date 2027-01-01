import { QUALITY_PERMISSIONS } from '@pm/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import { sessionQueryKey } from '../../api/query-keys';
import {
  type createFakeApi,
  OTHER_ORGANISATION_ID,
  refusal,
  TEST_ORGANISATION_ID,
  TEST_PROJECT,
  testUser,
} from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const twoCompanies = [
  { organisationId: TEST_ORGANISATION_ID, name: 'Gulf Build' },
  { organisationId: OTHER_ORGANISATION_ID, name: 'Harbour Consult' },
];
const operations = (call: ReturnType<typeof createFakeApi>['call']) =>
  call.mock.calls.map(([route]) => route.operationId);

describe('without a session', () => {
  it('sends_the_visitor_to_the_sign_in_page_with_the_page_they_asked_for', async () => {
    const { assign, router } = await renderApp({ user: null, path: '/status' });

    await waitFor(() => {
      expect(router.state.location.href).toBe('/sign-in?return_to=%2Fstatus');
    });
    expect(assign).not.toHaveBeenCalled();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('goes_straight_to_sign_in_cards_which_are_themselves_the_choice_of_party', async () => {
    const { assign } = await renderApp({ user: null, path: '/status', hasSignInCards: true });

    await waitFor(() => {
      expect(assign).toHaveBeenCalledExactlyOnceWith('/api/auth/login?return_to=%2Fstatus');
    });
  });

  it('asks_for_the_party_first_in_a_demo_that_signs_in_with_passwords', async () => {
    const { router } = await renderApp({ user: null, path: '/status', deploymentProfile: 'demo' });

    await screen.findByRole('heading', { level: 1, name: 'Who are you signing in as?' });
    expect(router.state.location.href).toBe('/sign-in?return_to=%2Fstatus');
  });

  it('does_not_sign_back_in_by_itself_after_the_server_ended_the_session', async () => {
    const { assign } = await renderApp({ user: 'revoked' });

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('/signed-out?reason=revoked');
    });
  });

  it('stops_a_redirect_loop_and_offers_a_button_instead', async () => {
    window.sessionStorage.setItem('pm.signin.started', String(Date.now()));

    const { assign } = await renderApp({ user: null });

    expect(await screen.findByRole('heading', { name: 'Sign-in failed' })).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    expect(assign).toHaveBeenCalledWith('/api/auth/login?return_to=%2F');
  });

  it('shows_an_error_with_a_retry_when_the_session_cannot_be_read', async () => {
    const user = refusal(503, 'SESSION_STORE_UNAVAILABLE', 'getSession');

    const { assign, api } = await renderApp({ path: '/my-work', user });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign-in is not available right now.',
    );
    expect(assign).not.toHaveBeenCalled();
    api.state.user = testUser();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'My work' })).toBeInTheDocument();
  });

  it('does_not_sign_back_in_by_itself_when_a_session_in_use_ends', async () => {
    const { assign, api, onUnauthorized, queryClient } = await renderApp({
      path: '/status?tab=a',
      user: testUser(),
    });
    await screen.findByRole('navigation', { name: 'Main navigation' });
    const signedOut = '/signed-out?reason=expired&return_to=%2Fstatus%3Ftab%3Da';

    api.state.user = null;
    onUnauthorized(refusal(401, 'SESSION_EXPIRED', 'listSessionProjects'));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(signedOut);
    });
    // Asked once more, on focus for one, the answer is still that a session ended here.
    await queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    expect(assign.mock.calls).toEqual([[signedOut]]);
  });

  it('never_reacts_to_the_401_of_the_session_call_itself', async () => {
    const { api, onUnauthorized } = await renderApp();
    await screen.findByRole('navigation', { name: 'Main navigation' });
    const before = operations(api.call).length;

    onUnauthorized(refusal(401, 'SESSION_EXPIRED', 'getSession'));

    expect(operations(api.call)).toHaveLength(before);
  });
});

describe('the company', () => {
  it('asks_which_company_first_and_then_shows_the_app', async () => {
    const user = testUser({ organisations: twoCompanies, organisationId: null });
    const { api } = await renderApp({ user });

    expect(await screen.findByRole('heading', { name: 'Choose a company' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Harbour Consult' }));

    expect(await screen.findByRole('heading', { name: 'My work' })).toBeInTheDocument();
    expect(api.call).toHaveBeenCalledWith(
      expect.objectContaining({ operationId: 'chooseSessionOrganisation' }),
      { body: { organisationId: OTHER_ORGANISATION_ID } },
    );
  });

  it('can_be_switched_from_the_account_menu_and_drops_what_the_other_company_saw', async () => {
    const { api, queryClient } = await renderApp({
      user: testUser({ organisations: twoCompanies }),
    });
    queryClient.setQueryData(['any-feature'], 'seen by Gulf Build');

    await userEvent.click(await screen.findByRole('button', { name: /Account menu/ }));
    const companies = screen.getByRole('group', { name: 'Company' });
    expect(within(companies).getByRole('button', { name: 'Gulf Build' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await userEvent.click(within(companies).getByRole('button', { name: 'Harbour Consult' }));

    await waitFor(() => {
      expect(within(companies).getByRole('button', { name: 'Harbour Consult' })).toHaveAttribute(
        'aria-current',
        'true',
      );
    });
    expect(operations(api.call)).toContain('chooseSessionOrganisation');
    expect(queryClient.getQueryData(['any-feature'])).toBeUndefined();
    const markOf = (name: string) =>
      within(companies).getByRole('button', { name }).querySelector('svg')?.getAttribute('class');
    expect(markOf('Harbour Consult')).not.toContain('invisible');
    expect(markOf('Gulf Build')).toContain('invisible');
  });

  it('says_so_when_the_account_belongs_to_no_company_and_still_lets_them_sign_out', async () => {
    const { assign } = await renderApp({
      user: testUser({ organisations: [], organisationId: null }),
    });

    expect(await screen.findByRole('heading', { name: 'No company yet' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('/signed-out');
    });
  });
});

describe('sign-out', () => {
  it('is_not_overtaken_by_a_request_that_was_still_on_its_way', async () => {
    const { api, assign, onUnauthorized, queryClient } = await renderApp({ user: testUser() });
    await userEvent.click(await screen.findByRole('button', { name: /Account menu/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('/signed-out');
    });

    // The page has not left yet, and a file it asked for comes back refused.
    api.state.user = null;
    onUnauthorized(refusal(401, 'SESSION_EXPIRED', 'downloadAttachment'));
    await queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    // Time for the screen to act on an answer, if it took one.
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(assign.mock.calls).toEqual([['/signed-out']]);
  });

  it('keeps_the_person_signed_in_and_says_so_when_it_fails', async () => {
    const { api, assign } = await renderApp();
    const answer = api.call.getMockImplementation();
    api.call.mockImplementation((route, options) =>
      route.operationId === 'logout'
        ? Promise.reject(refusal(503, 'SESSION_STORE_UNAVAILABLE', 'logout'))
        : (answer?.(route, options) ?? Promise.reject(new Error('no fake'))),
    );

    await userEvent.click(await screen.findByRole('button', { name: /Account menu/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('You are still signed in.');
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('the public pages', () => {
  const never: ApiClient = {
    call: vi.fn(() => new Promise<never>(() => undefined)),
    file: () => new Promise<never>(() => undefined),
  };

  it('signed_out_never_signs_in_by_itself', async () => {
    const { assign, api } = await renderApp({ path: '/signed-out', apiClient: never, user: null });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'You are signed out' }),
    ).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
    expect(api.call).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(assign).toHaveBeenCalledWith('/sign-in');
  });

  it.each([
    ['en', 'Your session has ended.', 'Sign in'],
    ['ar', 'انتهت جلستكم.', 'تسجيل الدخول'],
  ] as const)(
    'asks_for_the_password_again_after_a_session_that_ended_in_%s',
    async (language, words, action) => {
      const path = '/signed-out?reason=expired&return_to=%2Fprojects%2Fp%3Frev%3D2';
      const { assign } = await renderApp({ path, language, user: null });

      expect(await screen.findByText(new RegExp(words))).toBeInTheDocument();
      expect(assign).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole('button', { name: action }));
      expect(assign).toHaveBeenCalledWith(
        '/api/auth/login?return_to=%2Fprojects%2Fp%3Frev%3D2&fresh=1',
      );
    },
  );

  it('never_comes_back_from_the_signed_out_page_to_another_site', async () => {
    const path = '/signed-out?reason=expired&return_to=%2F%2Fevil.example';
    const { assign } = await renderApp({ path, user: null });

    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));

    expect(assign).toHaveBeenCalledWith('/api/auth/login?return_to=%2F&fresh=1');
  });

  it('says_nothing_about_the_sign_in_service_when_sign_out_succeeded', async () => {
    await renderApp({ path: '/signed-out', user: null });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('signed_out_warns_when_the_identity_provider_session_did_not_end', async () => {
    await renderApp({ path: '/signed-out?idp=failed', user: null });

    expect(await screen.findByRole('alert')).toHaveTextContent('Close the browser');
  });

  it.each([
    ['en', 'IDENTITY_NOT_LINKED', 'Your account is not invited to this system.'],
    ['ar', 'IDENTITY_NOT_LINKED', 'حسابكم غير مدعو إلى هذا النظام.'],
  ] as const)('login_failed_explains_the_code_in_%s', async (language, code, words) => {
    await renderApp({ path: `/login-failed?code=${code}`, language, user: null });

    expect(await screen.findByRole('alert')).toHaveTextContent(words);
  });

  it('login_failed_never_prints_what_an_unknown_code_says', async () => {
    await renderApp({ path: '/login-failed?code=%3Cb%3Ecall-this-number', user: null });

    expect(await screen.findByRole('alert')).toHaveTextContent('We could not sign you in.');
    expect(document.body).not.toHaveTextContent('call-this-number');
    expect(screen.getByText('Code: LOGIN_FAILED')).toBeInTheDocument();
  });
});

describe('a project', () => {
  const path = `/projects/${TEST_PROJECT.projectId}`;

  it('is_picked_from_the_top_bar_and_names_the_frame', async () => {
    const { router } = await renderApp();

    await userEvent.click(await screen.findByRole('button', { name: 'Switch project' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Marina Tower/ }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Marina Tower' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(path);
    expect(screen.getByRole('button', { name: 'Switch project' })).toHaveTextContent(
      'Marina Tower',
    );
  });

  it('shows_in_the_menu_only_what_the_server_grants', async () => {
    await renderApp({ path, permissions: [QUALITY_PERMISSIONS.viewInspections] });

    const menu = await screen.findByRole('navigation', { name: 'Main navigation' });
    expect(await within(menu).findByRole('link', { name: 'Quality' })).toBeInTheDocument();
    expect(within(menu).queryByRole('link', { name: 'Drawings' })).not.toBeInTheDocument();
  });

  it('is_not_found_when_the_person_has_no_seat_on_it', async () => {
    await renderApp({ path: '/projects/0190c7a1-0000-7000-8000-0000000000ff/quality' });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Page not found' }),
    ).toBeInTheDocument();
  });

  it('says_when_access_to_it_is_suspended', async () => {
    await renderApp({ path, projects: [{ ...TEST_PROJECT, suspended: true }] });

    expect(await screen.findByText(/is suspended/)).toBeInTheDocument();
  });
});
