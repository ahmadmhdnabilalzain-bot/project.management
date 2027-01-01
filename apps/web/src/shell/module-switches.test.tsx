import { DOCUMENT_CONTROL_PERMISSIONS, QUALITY_PERMISSIONS } from '@pm/contracts';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { disabledModulesRoute } from '@pm/contracts';
import { onlineManager } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { ApiError } from '../api/errors';
import { TEST_PROJECT } from '../test/fake-api';
import { renderApp } from '../test/render-app';

const navigation = () => screen.getByRole('navigation', { name: 'Main navigation' });

describe('module switches in the shell', () => {
  it('has no navigation entry and no page for a module that is off', async () => {
    await renderApp({ path: '/status', disabledModules: ['health'] });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Not part of this installation' }),
    ).toBeInTheDocument();
    expect(
      within(navigation()).queryByRole('link', { name: 'System status' }),
    ).not.toBeInTheDocument();
    expect(within(navigation()).getByRole('link', { name: 'Home' })).toBeInTheDocument();
  });

  it('hides a project module the same way', async () => {
    await renderApp({
      path: `/projects/${TEST_PROJECT.projectId}/quality`,
      disabledModules: ['quality'],
      permissions: [QUALITY_PERMISSIONS.viewInspections, DOCUMENT_CONTROL_PERMISSIONS.viewRegister],
    });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Not part of this installation' }),
    ).toBeInTheDocument();
    expect(within(navigation()).queryByRole('link', { name: 'Quality' })).not.toBeInTheDocument();
    expect(await within(navigation()).findByRole('link', { name: 'Drawings' })).toBeInTheDocument();
  });

  it('still calls an unknown address "not found"', async () => {
    await renderApp({ path: '/no-such-page', disabledModules: ['health'] });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Page not found' }),
    ).toBeInTheDocument();
  });
});

const offline = () =>
  new ApiError({ code: 'NETWORK', message: 'offline', operation: 'getDisabledModules' });
const apiClient = (call: ApiClient['call']): ApiClient => ({
  call,
  file: () => Promise.reject(new Error('This test prints nothing.')),
});
const failing = () => vi.fn().mockRejectedValue(offline());

describe('when the module list cannot be loaded', () => {
  afterEach(() => {
    onlineManager.setOnline(true);
    vi.useRealTimers();
  });

  const retryButton = () => screen.findByRole('button', { name: 'Try again' }, { timeout: 3000 });

  it('shows an error, never "everything on", and keeps language and sign-out', async () => {
    const call = failing();

    await renderApp({ path: '/my-work', disabledModules: null, apiClient: apiClient(call) });

    await retryButton();
    expect(call).toHaveBeenCalledWith(disabledModulesRoute, expect.anything());
    expect(call).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Account menu for / }));
    expect(screen.getByRole('button', { name: /العربية/ })).toBeInTheDocument();
  });

  it('shows the same error when the browser is offline', async () => {
    onlineManager.setOnline(false);

    await renderApp({ path: '/my-work', disabledModules: null, apiClient: apiClient(failing()) });

    expect(await retryButton()).toBeInTheDocument();
  });

  it('gives up on an API that never answers within 8 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const hanging = vi.fn(
      (_route: unknown, options?: { signal?: AbortSignal }) =>
        new Promise<never>((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(offline());
          });
        }),
    );

    await renderApp({ path: '/my-work', disabledModules: null, apiClient: apiClient(hanging) });
    await act(() => vi.advanceTimersByTimeAsync(8000));

    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('keeps the focus on retry, then moves it to the page', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const call = vi
      .fn()
      .mockRejectedValueOnce(offline())
      .mockRejectedValueOnce(offline())
      .mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await renderApp({ path: '/my-work', disabledModules: null, apiClient: apiClient(call) });
    const retry = await retryButton();

    await userEvent.click(retry);

    expect(await screen.findByText('Loading…')).toBeInTheDocument();
    expect(retry).toHaveFocus();

    await act(async () => {
      answer({ data: { disabled: [] } });
      await Promise.resolve();
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'My work' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('still opens the system status page, from the error screen too', async () => {
    await renderApp({ path: '/my-work', disabledModules: null, apiClient: apiClient(failing()) });
    await retryButton();

    await userEvent.click(screen.getByRole('link', { name: 'System status' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'System status' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
});
