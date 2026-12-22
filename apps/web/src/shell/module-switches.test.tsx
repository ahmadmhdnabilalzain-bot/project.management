import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { disabledModulesRoute } from '@pm/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { ApiError } from '../api/errors';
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
      path: '/projects/p1/quality',
      disabledModules: ['quality'],
      can: () => true,
    });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Not part of this installation' }),
    ).toBeInTheDocument();
    expect(within(navigation()).queryByRole('link', { name: 'Quality' })).not.toBeInTheDocument();
    expect(
      within(navigation()).getByRole('link', { name: 'Document control' }),
    ).toBeInTheDocument();
  });

  it('still calls an unknown address "not found"', async () => {
    await renderApp({ path: '/no-such-page', disabledModules: ['health'] });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Page not found' }),
    ).toBeInTheDocument();
  });

  it('asks the API and shows an error, never "everything on", until it answers', async () => {
    const call = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({ code: 'NETWORK', message: 'offline', operation: 'getDisabledModules' }),
      )
      .mockResolvedValue({ data: { disabled: [] } });

    await renderApp({ disabledModules: null, apiClient: { call } as unknown as ApiClient });

    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(call).toHaveBeenCalledWith(disabledModulesRoute, expect.anything());

    await userEvent.click(retry);

    expect(await screen.findByRole('heading', { level: 1, name: 'My work' })).toBeInTheDocument();
  });
});
