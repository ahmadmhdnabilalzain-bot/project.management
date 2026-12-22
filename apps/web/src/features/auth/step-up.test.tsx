import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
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

async function asked(options: Parameters<typeof renderApp>[0] = {}) {
  const app = await renderApp({ path: '/status?tab=1', ...options });
  act(() => {
    app.stepUp.request(stepUpError());
  });
  return app;
}

describe('an action that needs a fresh sign-in', () => {
  it('explains_why_and_goes_to_the_step_up_route_with_the_page_to_come_back_to', async () => {
    const { assign } = await asked();

    const dialog = await screen.findByRole('dialog', { name: 'Confirm it’s you' });
    expect(dialog).toHaveAccessibleDescription(/sign in again/i);
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Continue to sign-in' }));

    expect(assign).toHaveBeenCalledWith(
      '/api/auth/step-up?acr=pm-password&return_to=%2Fstatus%3Ftab%3D1',
    );
  });

  it('can_be_put_off_without_leaving_the_page', async () => {
    const { assign } = await asked();

    await userEvent.click(await screen.findByRole('button', { name: 'Not now' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(assign).not.toHaveBeenCalled();
  });

  it('speaks_arabic', async () => {
    await asked({ language: 'ar' });

    expect(await screen.findByRole('dialog', { name: 'أكدوا هويتكم' })).toBeInTheDocument();
  });

  it('asks_for_the_stronger_level_only_when_the_server_names_it', async () => {
    const app = await renderApp({ path: '/status' });
    act(() => {
      app.stepUp.request(stepUpError({ acr: 'something-else' }));
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Continue to sign-in' }));

    expect(app.assign).toHaveBeenCalledWith(
      '/api/auth/step-up?acr=pm-password&return_to=%2Fstatus',
    );
  });
});

describe('a step-up that failed', () => {
  it('says_nothing_changed_on_the_page_it_came_back_to', async () => {
    const { router } = await renderApp({ path: '/status?tab=1&step_up=failed' });

    const dialog = await screen.findByRole('dialog', { name: 'We could not confirm it was you' });
    expect(dialog).toHaveAccessibleDescription(/nothing was changed/i);
    expect(dialog).not.toHaveTextContent(/second factor/i);
    expect(await seriousViolations()).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'OK' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(router.state.location.href).toBe('/status?tab=1');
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
