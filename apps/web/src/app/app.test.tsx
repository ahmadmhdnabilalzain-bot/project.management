import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/errors';
import { renderApp } from '../test/render-app';
import { render } from '@testing-library/react';
import { RouteErrorPage } from './route-error-page';
import { createI18n } from '../i18n';
import { I18nextProvider } from 'react-i18next';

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
    expect(await screen.findByRole('link', { name: 'Home' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    // Not project work: only an administrator of the installation sees it.
    expect(screen.queryByRole('link', { name: 'System status' })).not.toBeInTheDocument();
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
