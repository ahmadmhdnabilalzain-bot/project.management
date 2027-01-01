import { sessionRoute } from '@pm/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../api/client';
import { ApiError } from '../../api/errors';
import { seriousViolations } from '../../test/axe';
import { renderApp } from '../../test/render-app';

const stepUpError = (params: Record<string, string | number> = { acr: 'pm-password' }) =>
  new ApiError({
    code: 'STEP_UP_REQUIRED',
    status: 401,
    operation: 'revokeSessions',
    message: 'Refused with 401.',
    problem: {
      type: 'about:blank',
      title: 'Refused',
      status: 401,
      code: 'STEP_UP_REQUIRED',
      requestId: 'req-test',
      params,
    },
  });

const dialogs = () => screen.queryAllByRole('dialog');
/** What the browser does on Escape, which jsdom does not. */
const cancel = (dialog: HTMLElement) =>
  fireEvent(dialog, new Event('cancel', { cancelable: true }));

async function asked(options: Parameters<typeof renderApp>[0] = {}) {
  const app = await renderApp({ path: '/status?tab=1', ...options });
  act(() => {
    void app.stepUp.request(stepUpError());
  });
  return app;
}

describe('an action that needs a fresh sign-in', () => {
  it('says_what_is_kept_only_when_every_held_action_keeps_it', async () => {
    const app = await renderApp({ path: '/status' });
    act(() => {
      void app.stepUp.request(stepUpError(), { keepsInput: true });
    });
    const dialog = await screen.findByRole('dialog', { name: 'Confirm it’s you' });
    expect(dialog).toHaveTextContent('What you entered for it is kept.');
    act(() => {
      void app.stepUp.request(stepUpError());
    });
    expect(dialog).toHaveTextContent('Anything typed here and not yet saved is lost.');
  });

  it('explains_why_and_goes_to_the_step_up_route_with_the_page_to_come_back_to', async () => {
    const { assign } = await asked();

    const dialog = await screen.findByRole('dialog', { name: 'Confirm it’s you' });
    expect(dialog).toHaveAccessibleDescription(/sign in again/i);
    expect(await seriousViolations()).toEqual([]);
    const onward = screen.getByRole('button', { name: 'Continue to sign-in' });
    expect(onward).toHaveFocus();
    await userEvent.click(onward);

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(
        '/api/auth/step-up?acr=pm-password&return_to=%2Fstatus%3Ftab%3D1',
      );
    });
    await userEvent.click(onward);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('can_be_put_off_without_leaving_the_page', async () => {
    const { assign } = await asked();

    await userEvent.click(await screen.findByRole('button', { name: 'Not now' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    ['Escape', () => cancel(screen.getByRole('dialog'))],
    ['the X', () => userEvent.click(screen.getByRole('button', { name: 'Close' }))],
  ])('is_put_off_with_%s', async (_name, put) => {
    const { assign } = await asked();
    await screen.findByRole('dialog');

    await act(async () => {
      await put();
    });

    await waitFor(() => {
      expect(dialogs()).toHaveLength(0);
    });
    expect(assign).not.toHaveBeenCalled();
  });

  it('asks_for_the_second_level_when_the_server_names_it', async () => {
    const app = await renderApp({ path: '/status' });
    act(() => {
      void app.stepUp.request(stepUpError({ acr: 'pm-mfa' }));
      // A weaker refusal that arrives after it does not lower what is asked.
      void app.stepUp.request(stepUpError({ acr: 'pm-password' }));
    });
    sessionStorage.removeItem('pm.stepUpLevel');

    expect(await screen.findAllByRole('dialog')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Continue to sign-in' }));

    await waitFor(() => {
      expect(app.assign).toHaveBeenCalledWith('/api/auth/step-up?acr=pm-mfa&return_to=%2Fstatus');
    });
    // So that "Sign in again" asks for the same after a failure.
    await waitFor(() => {
      expect(sessionStorage.getItem('pm.stepUpLevel')).toBe('pm-mfa');
    });
  });

  it('goes_to_the_ordinary_sign_in_when_the_session_has_ended_meanwhile', async () => {
    const app = await renderApp({ path: '/status' });
    const call = app.api.client.call.bind(app.api.client);
    vi.spyOn(app.api.client, 'call').mockImplementation((route, options) =>
      route.operationId === sessionRoute.operationId
        ? Promise.resolve({ status: 200, data: { authenticated: false } } as never)
        : call(route, options),
    );
    act(() => {
      void app.stepUp.request(stepUpError());
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Continue to sign-in' }));

    await waitFor(() => {
      expect(app.assign).toHaveBeenCalledWith('/api/auth/login?return_to=%2Fstatus');
    });
  });

  it.each([
    ['busy', { status: 429, code: 'RATE_LIMITED' }, /not available right now/i],
    ['down', { status: 503, code: 'SERVICE_UNAVAILABLE' }, /not available right now/i],
    ['offline', { status: undefined, code: 'API_NETWORK_ERROR' }, /offline/i],
  ])('says_in_the_dialog_that_sign_in_is_%s_and_stays', async (_name, failure, words) => {
    const app = await renderApp({ path: '/status' });
    const call = app.api.client.call.bind(app.api.client);
    vi.spyOn(app.api.client, 'call').mockImplementation((route, options) =>
      route.operationId === sessionRoute.operationId
        ? Promise.reject(
            new ApiError({
              code: failure.code,
              ...(failure.status === undefined ? {} : { status: failure.status }),
              operation: route.operationId,
              message: 'Refused.',
            }),
          )
        : call(route, options),
    );
    act(() => {
      void app.stepUp.request(stepUpError());
    });

    const onward = await screen.findByRole('button', { name: 'Continue to sign-in' });
    await userEvent.click(onward);

    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(words);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onward).not.toHaveAttribute('aria-disabled');
    expect(app.assign).not.toHaveBeenCalled();
  });

  it('keeps_the_hash_and_drops_an_old_mark_from_where_it_comes_back_to', async () => {
    const app = await renderApp({ path: '/status?tab=1&step_up=failed#top' });
    act(() => {
      void app.stepUp.request(stepUpError());
    });

    expect(await screen.findByRole('dialog', { name: 'Confirm it’s you' })).toBeInTheDocument();
    expect(dialogs()).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Continue to sign-in' }));

    await waitFor(() => {
      expect(app.assign).toHaveBeenCalledWith(
        `/api/auth/step-up?acr=pm-password&return_to=${encodeURIComponent('/status?tab=1#top')}`,
      );
    });
    expect(app.router.state.location.href).toBe('/status?tab=1#top');
  });

  it('holds_the_refused_call_until_the_prompt_is_put_off_so_no_screen_shows_an_error', async () => {
    const app = await renderApp({ path: '/status' });
    const client = createApiClient({
      baseUrl: '/api',
      onStepUpRequired: app.stepUp.request,
      fetchFn: () =>
        Promise.resolve(
          new Response(JSON.stringify(stepUpError().problem), {
            status: 401,
            headers: { 'content-type': 'application/problem+json' },
          }),
        ),
    });
    const settled = vi.fn();
    let call: Promise<unknown> | undefined;
    act(() => {
      call = client.call(sessionRoute).then(settled, settled);
    });

    await screen.findByRole('dialog');
    expect(settled).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));

    await call;
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({ code: 'STEP_UP_REQUIRED' }));
  });

  it('closes_the_account_menu_and_gives_it_back_the_focus', async () => {
    const app = await renderApp({ path: '/status' });
    const menu = screen.getByRole('button', { name: /Account menu/ });
    await userEvent.click(menu);
    act(() => {
      void app.stepUp.request(stepUpError());
    });

    await screen.findByRole('dialog');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));

    await waitFor(() => {
      expect(menu).toHaveFocus();
    });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });

  it('speaks_arabic', async () => {
    await asked({ language: 'ar' });

    expect(await screen.findByRole('dialog', { name: 'أكدوا هويتكم' })).toBeInTheDocument();
  });

  it('asks_for_the_stronger_level_only_when_the_server_names_it', async () => {
    const app = await renderApp({ path: '/status' });
    act(() => {
      void app.stepUp.request(stepUpError({ acr: 'something-else' }));
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Continue to sign-in' }));

    expect(app.assign).toHaveBeenCalledWith(
      '/api/auth/step-up?acr=pm-password&return_to=%2Fstatus',
    );
  });
});

/** Holds every session answer until the test gives it. */
function slowSession(app: Awaited<ReturnType<typeof renderApp>>) {
  const answers: { ok: () => void; refuse: (error: Error) => void }[] = [];
  const call = app.api.client.call.bind(app.api.client);
  vi.spyOn(app.api.client, 'call').mockImplementation((route, options) =>
    route.operationId === sessionRoute.operationId
      ? new Promise((resolve, reject) => {
          answers.push({
            ok: () => {
              resolve({ status: 200, data: { authenticated: true } });
            },
            refuse: reject,
          });
        })
      : call(route, options),
  );
  return answers;
}

const offline = () =>
  new ApiError({ code: 'API_NETWORK_ERROR', operation: 'getSession', message: 'Offline.' });

describe('a sign-in still under way when the prompt is closed', () => {
  const ways = [
    ['Not now', '/status', () => userEvent.click(screen.getByRole('button', { name: 'Not now' }))],
    ['the X', '/status', () => userEvent.click(screen.getByRole('button', { name: 'Close' }))],
    ['Escape', '/status', () => cancel(screen.getByRole('dialog'))],
    [
      'Close',
      '/status?step_up=failed',
      () => userEvent.click(screen.getByText('Close', { selector: 'button' })),
    ],
  ] as const;

  it.each(ways)('never_leaves_the_page_after_%s', async (_name, path, close) => {
    const app = await renderApp({ path });
    const answers = slowSession(app);
    if (!path.includes('step_up')) act(() => void app.stepUp.request(stepUpError()));
    await userEvent.click(
      await screen.findByRole('button', { name: /Continue to sign-in|Sign in again/ }),
    );

    await act(async () => {
      await close();
    });
    await act(async () => {
      answers[0]?.ok();
      await Promise.resolve();
    });

    expect(app.assign).not.toHaveBeenCalled();
  });

  it('says_nothing_in_a_newer_prompt_and_does_not_leave_for_the_older_one', async () => {
    const app = await renderApp({ path: '/status' });
    const answers = slowSession(app);
    act(() => void app.stepUp.request(stepUpError()));
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to sign-in' }));
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    act(() => void app.stepUp.request(stepUpError()));
    const onward = await screen.findByRole('button', { name: 'Continue to sign-in' });
    expect(onward).not.toHaveAttribute('aria-disabled');

    await act(async () => {
      answers[0]?.refuse(offline());
      await Promise.resolve();
    });

    expect(within(screen.getByRole('dialog')).queryByRole('alert')).not.toBeInTheDocument();
    expect(app.assign).not.toHaveBeenCalled();
  });

  it('forgets_what_went_wrong_once_the_prompt_is_closed', async () => {
    const app = await renderApp({ path: '/status' });
    const answers = slowSession(app);
    act(() => void app.stepUp.request(stepUpError()));
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to sign-in' }));
    await act(async () => {
      answers[0]?.refuse(offline());
      await Promise.resolve();
    });
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    act(() => void app.stepUp.request(stepUpError()));

    await screen.findByRole('dialog');
    expect(within(screen.getByRole('dialog')).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('takes_a_refused_session_check_for_a_session_that_ended', async () => {
    const app = await renderApp({ path: '/status' });
    const answers = slowSession(app);
    act(() => void app.stepUp.request(stepUpError()));
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to sign-in' }));

    await act(async () => {
      answers[0]?.refuse(
        new ApiError({
          code: 'SESSION_EXPIRED',
          status: 401,
          operation: 'getSession',
          message: 'Refused.',
        }),
      );
      await Promise.resolve();
    });

    expect(app.assign).toHaveBeenCalledWith('/api/auth/login?return_to=%2Fstatus');
  });
});

describe('moving within the app while the prompt is up', () => {
  it.each(['back', 'a link'])('puts_the_prompt_off_on_%s', async (how) => {
    const app = await renderApp({ path: '/status' });
    await act(async () => {
      await app.router.navigate({ to: '/' });
    });
    const settled = vi.fn();
    act(() => void app.stepUp.request(stepUpError()).then(settled));
    await screen.findByRole('dialog');

    await act(async () => {
      if (how === 'back') app.router.history.back();
      else await app.router.navigate({ to: '/status' });
    });

    await waitFor(() => {
      expect(dialogs()).toHaveLength(0);
    });
    expect(settled).toHaveBeenCalled();
    expect(app.assign).not.toHaveBeenCalled();
  });
});

/** Presses Continue with a session that answers, so that the browser has been sent away. */
async function sentAway() {
  const app = await renderApp({ path: '/status' });
  act(() => void app.stepUp.request(stepUpError()));
  await userEvent.click(await screen.findByRole('button', { name: 'Continue to sign-in' }));
  await waitFor(() => {
    expect(app.assign).toHaveBeenCalledTimes(1);
  });
  return app;
}

describe('once the browser has been sent to sign in', () => {
  it('cannot_be_closed_and_says_that_it_is_opening', async () => {
    const { assign } = await sentAway();
    const dialog = screen.getByRole('dialog');

    expect(within(dialog).getByRole('status')).toHaveTextContent('Opening the sign-in page…');
    expect(within(dialog).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Not now' })).not.toBeInTheDocument();
    const onward = within(dialog).getByRole('button', { name: /^Continue to sign-in/ });
    expect(onward).toHaveAttribute('aria-disabled', 'true');
    act(() => {
      cancel(dialog);
    });
    await userEvent.click(dialog);

    expect(dialogs()).toHaveLength(1);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('can_be_closed_or_retried_if_the_page_is_still_here_15_seconds_later', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { assign } = await sentAway();

      await act(() => vi.advanceTimersByTimeAsync(15_000));

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByRole('status')).toHaveTextContent('The sign-in page did not open');
      expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
      await waitFor(() => {
        expect(assign).toHaveBeenCalledTimes(2);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts_afresh_when_the_person_comes_back_from_the_provider', async () => {
    await sentAway();

    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Not now' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Continue to sign-in' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });
});

describe('an attempt nobody is waiting for any more', () => {
  it.each(['moving within the app', 'unmounting'])('is_cancelled_by_%s', async (how) => {
    const app = await renderApp({ path: '/status' });
    const answers = slowSession(app);
    act(() => void app.stepUp.request(stepUpError()));
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to sign-in' }));

    await act(async () => {
      if (how === 'unmounting') app.unmount();
      else await app.router.navigate({ to: '/' });
    });
    await act(async () => {
      answers[0]?.ok();
      await Promise.resolve();
    });

    expect(app.assign).not.toHaveBeenCalled();
  });
});

describe('a step-up that failed', () => {
  it('says_nothing_changed_on_the_page_it_came_back_to', async () => {
    const { router } = await renderApp({ path: '/status?tab=1&step_up=failed#top' });

    const dialog = await screen.findByRole('dialog', { name: 'We could not confirm it was you' });
    expect(dialog).toHaveAccessibleDescription(/nothing was changed/i);
    expect(dialog).not.toHaveTextContent(/second factor/i);
    expect(await seriousViolations()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Sign in again' })).toHaveFocus();
    const entries = router.history.length;
    await userEvent.click(screen.getByText('Close', { selector: 'button' }));

    await waitFor(() => {
      expect(dialogs()).toHaveLength(0);
    });
    expect(router.state.location.href).toBe('/status?tab=1#top');
    expect(router.history.length).toBe(entries);
  });

  it('offers_to_try_again_at_the_level_that_was_asked', async () => {
    sessionStorage.setItem('pm.stepUpLevel', 'pm-mfa');
    const { assign } = await renderApp({ path: '/status?step_up=failed' });

    await userEvent.click(await screen.findByRole('button', { name: 'Sign in again' }));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('/api/auth/step-up?acr=pm-mfa&return_to=%2Fstatus');
    });
  });

  it('says_how_long_to_wait_when_the_server_asked_for_that', async () => {
    const { router } = await renderApp({ path: '/status?step_up=wait&retry_in=2' });

    const dialog = await screen.findByRole('dialog', { name: 'Please wait a moment' });
    expect(dialog).toHaveAccessibleDescription(/in 2 minutes/i);
    await userEvent.click(screen.getByText('Close', { selector: 'button' }));

    expect(router.state.location.href).toBe('/status');
  });

  it.each(['', '&retry_in=-3', '&retry_in=abc', '&retry_in=100000'])(
    'never_prints_what_the_address_says_about_the_wait%s',
    async (query) => {
      await renderApp({ path: `/status?step_up=wait${query}` });

      expect(await screen.findByRole('dialog')).toHaveAccessibleDescription(/in 1 minute\./i);
    },
  );

  it('says_how_long_on_the_sign_in_failure_page_too', async () => {
    await renderApp({ path: '/login-failed?code=RATE_LIMITED&retry_in=3', user: null });

    expect(await screen.findByRole('alert')).toHaveTextContent(/in 3 minutes/i);
  });

  it('opens_only_for_the_failed_mark', async () => {
    await renderApp({ path: '/status?step_up=ok' });

    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(dialogs()).toHaveLength(0);
  });

  it('speaks_arabic_there_too', async () => {
    await renderApp({ path: '/status?step_up=failed', language: 'ar' });

    expect(
      await screen.findByRole('dialog', { name: 'تعذر علينا التأكد من هويتكم' }),
    ).toBeInTheDocument();
  });

  it('does_not_name_a_second_factor_on_the_sign_in_failure_page', async () => {
    await renderApp({ path: '/login-failed?code=STEP_UP_NOT_SATISFIED', user: null });

    expect(await screen.findByRole('alert')).not.toHaveTextContent(/second factor/i);
  });
});

describe('while the server asks for a wait', () => {
  const PATH = '/status?step_up=wait&retry_in=2';
  const button = (name: string) => screen.queryByRole('button', { name });
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it('offers_only_to_close_and_offers_the_sign_in_when_the_time_has_passed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sessionStorage.clear();
    const { assign } = await renderApp({ path: PATH });
    const dialog = await screen.findByRole('dialog', { name: 'Please wait a moment' });
    const close = within(dialog).getByText('Close', { selector: 'button' });
    expect(close).toHaveFocus();
    expect(button('Sign in again')).not.toBeInTheDocument();

    await pass(119_000);
    expect(button('Sign in again')).not.toBeInTheDocument();
    await pass(1_000);

    expect(dialog).toHaveAccessibleName('You can try again');
    expect(within(dialog).getByRole('status')).toHaveTextContent('You can try again');
    expect(within(dialog).getByRole('button', { name: 'Sign in again' })).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('counts_from_the_first_time_it_was_shown_also_across_a_reload', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sessionStorage.clear();
    const first = await renderApp({ path: PATH });
    await screen.findByRole('dialog');
    first.unmount();
    await pass(120_000);

    await renderApp({ path: PATH });

    expect(await screen.findByRole('button', { name: 'Sign in again' })).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('forgets_the_time_once_closed_so_that_a_later_wait_starts_in_full', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sessionStorage.clear();
    const first = await renderApp({ path: PATH });
    await screen.findByRole('dialog');
    await userEvent.click(screen.getByText('Close', { selector: 'button' }));
    first.unmount();
    await pass(120_000);

    await renderApp({ path: PATH });

    await screen.findByRole('dialog', { name: 'Please wait a moment' });
    expect(button('Sign in again')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  async function waitedOut(path = PATH) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sessionStorage.clear();
    const app = await renderApp({ path });
    await screen.findByRole('dialog');
    await pass(120_000);
    return app;
  }

  it('drops_the_stored_time_when_the_person_goes_on_to_sign_in', async () => {
    const { assign } = await waitedOut();
    expect(sessionStorage.getItem('pm.stepUpWaitUntil')).not.toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Sign in again' }));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledTimes(1);
    });
    expect(sessionStorage.getItem('pm.stepUpWaitUntil')).toBeNull();
    vi.useRealTimers();
  });

  it('does_not_wait_again_after_a_reload_when_the_sign_in_page_did_not_open', async () => {
    const app = await waitedOut();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    await pass(15_000);

    // The address no longer asks for a wait, so a reload of it shows none.
    expect(app.router.history.location.href).toBe('/status');
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('status')).toHaveTextContent('The sign-in page did not open');
    expect(within(dialog).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    vi.useRealTimers();
  });

  it.each([
    ['still on screen', false],
    ['closed', true],
  ])('makes_an_action_wait_too_while_the_wait_is_%s', async (_name, isClosed) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sessionStorage.clear();
    const app = await renderApp({ path: PATH });
    await screen.findByRole('dialog');
    if (isClosed) await userEvent.click(screen.getByText('Close', { selector: 'button' }));

    act(() => void app.stepUp.request(stepUpError()));

    await screen.findByRole('dialog', { name: 'Please wait a moment' });
    expect(button('Continue to sign-in')).not.toBeInTheDocument();
    await pass(120_000);
    expect(await screen.findByRole('button', { name: 'Continue to sign-in' })).toBeInTheDocument();
    vi.useRealTimers();
  });
});
