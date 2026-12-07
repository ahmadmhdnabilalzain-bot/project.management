import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import { API_CLIENT_ERROR, ApiError } from '../../api/errors';
import { renderApp } from '../../test/render-app';

type CallFn = (route: { operationId: string }) => Promise<unknown>;

function clientFor(call: CallFn): ApiClient {
  return { call } as ApiClient;
}

const ok = (operationId: string): Promise<unknown> =>
  Promise.resolve(
    operationId === 'getHealth'
      ? { status: 200, data: { status: 'ok' } }
      : { status: 200, data: { status: 'ready', checks: { database: 'up' } } },
  );

describe('StatusPage', () => {
  it('shows_a_loading_state_while_the_api_has_not_answered', async () => {
    await renderApp({ path: '/status', apiClient: clientFor(() => new Promise(() => undefined)) });

    expect(await screen.findByRole('status')).toHaveTextContent('Checking…');
  });

  it('shows_liveness_readiness_and_database_when_the_api_is_healthy', async () => {
    await renderApp({ path: '/status', apiClient: clientFor((route) => ok(route.operationId)) });

    expect(await screen.findByText('Running')).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByText('Up')).toBeInTheDocument();
    expect(screen.getByText(/^Last checked:/)).toBeInTheDocument();
  });

  it('shows_not_ready_and_database_down_for_a_declared_503_readiness_answer', async () => {
    const call: CallFn = (route) =>
      route.operationId === 'getHealth'
        ? ok('getHealth')
        : Promise.resolve({
            status: 503,
            data: { status: 'not_ready', checks: { database: 'down' } },
          });
    await renderApp({ path: '/status', apiClient: clientFor(call) });

    expect(await screen.findByText('Not ready')).toBeInTheDocument();
    expect(screen.getByText('Down')).toBeInTheDocument();
  });

  it('shows_an_error_with_the_code_and_reference_when_the_api_call_fails', async () => {
    const failure = new ApiError({
      code: API_CLIENT_ERROR.network,
      message: 'getReady could not reach the API.',
      operation: 'getReady',
      requestId: 'req-99',
    });
    await renderApp({ path: '/status', apiClient: clientFor(() => Promise.reject(failure)) });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The API did not answer');
    expect(alert).toHaveTextContent('Code: API_NETWORK_ERROR');
    expect(alert).toHaveTextContent('Reference: req-99');
  });

  it('recovers_when_the_user_checks_again_after_a_failure', async () => {
    const call = vi
      .fn<CallFn>()
      .mockRejectedValueOnce(
        new ApiError({
          code: API_CLIENT_ERROR.timeout,
          message: 'timeout',
          operation: 'getHealth',
        }),
      )
      .mockImplementation((route) => ok(route.operationId));
    await renderApp({ path: '/status', apiClient: clientFor(call) });
    await screen.findByRole('alert');

    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));

    await waitFor(() => {
      expect(screen.getByText('Ready')).toBeInTheDocument();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('renders_arabic_text_and_latin_digits_when_the_language_is_arabic', async () => {
    await renderApp({
      path: '/status',
      language: 'ar',
      apiClient: clientFor((route) => ok(route.operationId)),
    });

    expect(await screen.findByText('جاهزة')).toBeInTheDocument();
    expect(screen.getByText(/^آخر فحص:/)).not.toHaveTextContent(/[٠-٩]/u);
  });
});
