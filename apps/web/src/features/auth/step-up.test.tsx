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

    expect(await screen.findAllByRole('dialog')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Continue to sign-in' }));

    await waitFor(() => {
      expect(app.assign).toHaveBeenCalledWith('/api/auth/step-up?acr=pm-mfa&return_to=%2Fstatus');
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
