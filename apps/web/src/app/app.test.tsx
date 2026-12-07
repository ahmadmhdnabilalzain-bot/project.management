import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/errors';
import { fakeAuth, renderApp } from '../test/render-app';
import { render } from '@testing-library/react';
import { RouteErrorPage } from './route-error-page';
import { createI18n } from '../i18n';
import { I18nextProvider } from 'react-i18next';

describe('authentication gate', () => {
  it('sends_an_anonymous_visitor_to_sign_in_and_remembers_where_they_were_going', async () => {
    const auth = fakeAuth({ isAuthenticated: false });

    await renderApp({ auth, path: '/status' });

    await waitFor(() => {
      expect(auth.signinRedirect).toHaveBeenCalledTimes(1);
    });
    expect(auth.signinRedirect).toHaveBeenCalledWith({ state: { returnTo: '/status' } });
    expect(screen.getByRole('status')).toHaveTextContent('Redirecting to sign in…');
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('shows_the_shell_and_the_users_name_once_signed_in', async () => {
    await renderApp({ auth: fakeAuth({ name: 'Layla Hassan' }) });

    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByText('Welcome, Layla Hassan')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Account menu for Layla Hassan/ }),
    ).toBeInTheDocument();
  });

  it('shows_a_sign_in_error_with_a_retry_that_signs_in_again', async () => {
    const auth = fakeAuth({ isAuthenticated: false, error: new Error('network down') });
    await renderApp({ auth });

    expect(await screen.findByText('Sign-in failed')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in again' }));

    expect(auth.signinRedirect).toHaveBeenCalledWith({ state: { returnTo: '/' } });
  });
});

describe('routing', () => {
  it('renders_the_not_found_page_inside_the_shell_for_an_unknown_path', async () => {
    await renderApp({ path: '/no/such/page' });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Page not found' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the dashboard' })).toHaveAttribute(
      'href',
      '/',
    );
  });

  it('marks_the_current_page_in_the_side_navigation', async () => {
    await renderApp({ path: '/' });
    expect(await screen.findByRole('link', { name: 'Dashboard' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'System status' })).not.toHaveAttribute('aria-current');
  });
});

describe('RouteErrorPage (root error boundary)', () => {
  async function renderError(error: Error, reset = vi.fn()) {
    const i18n = await createI18n({
      storage: window.localStorage,
      browserLanguages: ['en'],
      root: document.documentElement,
    });
    render(
      <I18nextProvider i18n={i18n}>
        <RouteErrorPage error={error} reset={reset} />
      </I18nextProvider>,
    );
    return reset;
  }

  it('shows_a_safe_message_without_leaking_the_error_details', async () => {
    await renderError(new Error('SELECT * FROM secrets failed'));

    expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument();
    expect(screen.queryByText(/SELECT/)).not.toBeInTheDocument();
  });

  it('shows_the_request_reference_for_api_errors_and_retries_on_demand', async () => {
    const error = new ApiError({
      code: 'INTERNAL_ERROR',
      message: 'boom',
      operation: 'getReady',
      requestId: 'req-42',
    });
    const reset = await renderError(error);

    expect(screen.getByText('Reference: req-42')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
