import { mobileInstallationRoute } from '@pm/contracts';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import { refusal } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const installation = {
  issuer: 'https://sso.example.test/realms/pm',
  clientId: 'pm-mobile',
  minimumAppVersion: '0.1.0',
};

function apiThat(answer: () => Promise<unknown>) {
  const call = vi.fn((route: { operationId: string }) =>
    route.operationId === mobileInstallationRoute.operationId
      ? answer()
      : Promise.reject(new Error('Not about phones.')),
  );
  return { call, client: { call, file: call } as unknown as ApiClient };
}

const openMenu = async () =>
  userEvent.click(await screen.findByRole('button', { name: /Dev User/ }));

describe('connecting a phone', () => {
  it.each([
    ['en', 'Connect a phone'],
    ['ar', 'ربط هاتف'],
  ] as const)('shows_the_address_and_its_code_in_%s', async (language, name) => {
    const api = apiThat(() => Promise.resolve({ status: 200, data: installation }));
    await renderApp({ language, apiClient: api.client });
    await userEvent.click(await screen.findByRole('button', { name: /Dev User/ }));

    await userEvent.click(await screen.findByRole('button', { name }));

    // The code holds what the phone needs to start, and nothing of the person.
    expect(screen.getByText(window.location.origin)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: new RegExp(window.location.origin) })).toBeVisible();
  });

  it('is_not_offered_where_the_installation_has_phones_off', async () => {
    const api = apiThat(() =>
      Promise.reject(refusal(404, 'NOT_FOUND', mobileInstallationRoute.operationId)),
    );
    await renderApp({ apiClient: api.client });
    await openMenu();

    await vi.waitFor(() => {
      expect(api.call).toHaveBeenCalled();
    });
    expect(screen.queryByRole('button', { name: 'Connect a phone' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('is_not_asked_about_until_the_menu_is_opened', async () => {
    const api = apiThat(() => Promise.resolve({ status: 200, data: installation }));
    await renderApp({ apiClient: api.client });
    await screen.findByRole('main');

    expect(api.call).not.toHaveBeenCalledWith(mobileInstallationRoute, expect.anything());
  });
});
