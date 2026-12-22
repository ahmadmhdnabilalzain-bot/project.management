import { previewInvitationRoute, startInvitationRoute } from '@pm/contracts';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../api/client';
import { refusal } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';

const TOKEN = '0190c7a1-0000-7000-8000-000000000002.a-secret-part';
const PROVIDER = 'https://idp.example.test/auth';

/** Answers the two invitation routes; `preview` may be a failure. */
function invitationApi(preview?: Error) {
  const call = vi.fn((route: { operationId: string }) => {
    if (route.operationId === startInvitationRoute.operationId) {
      return Promise.resolve({ status: 200, data: { authorizationUrl: PROVIDER } });
    }
    return preview === undefined
      ? Promise.resolve({
          status: 200,
          data: { tenantName: 'Falcon Developments', organisationName: 'Gulf Build' },
        })
      : Promise.reject(preview);
  });
  return { client: { call } as unknown as ApiClient, call };
}

const open = (apiClient: ApiClient, path = `/invitation#${TOKEN}`, language: 'en' | 'ar' = 'en') =>
  renderApp({ path, user: null, apiClient, language });

describe('an invitation link', () => {
  it('names who invites, without a session and without signing in by itself', async () => {
    const api = invitationApi();

    const { assign } = await open(api.client);

    expect(await screen.findByText('Gulf Build')).toBeInTheDocument();
    expect(screen.getByText('Falcon Developments')).toBeInTheDocument();
    expect(api.call).toHaveBeenCalledWith(previewInvitationRoute, { body: { token: TOKEN } });
    expect(assign).not.toHaveBeenCalled();
  });

  it('sends the person to sign in when they accept', async () => {
    const api = invitationApi();
    const { assign } = await open(api.client);

    await userEvent.click(await screen.findByRole('button', { name: 'Sign in to accept' }));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(PROVIDER);
    });
    expect(api.call).toHaveBeenCalledWith(startInvitationRoute, { body: { token: TOKEN } });
  });

  it.each([
    ['en', 'This invitation cannot be used.'],
    ['ar', 'لا يمكن استخدام هذه الدعوة.'],
  ] as const)('says only that a dead invitation cannot be used, in %s', async (language, words) => {
    const api = invitationApi(refusal(422, 'TENANCY_RULE', 'previewInvitation'));

    await open(api.client, `/invitation#${TOKEN}`, language);

    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(screen.queryByRole('button', { name: /sign in|الدخول/i })).not.toBeInTheDocument();
  });

  it('says the same for a link that has no invitation in it', async () => {
    const api = invitationApi();

    await open(api.client, '/invitation');

    expect(await screen.findByRole('alert')).toHaveTextContent('This invitation cannot be used.');
    expect(api.call).not.toHaveBeenCalled();
  });

  it('offers to try again when the answer did not come', async () => {
    const api = invitationApi(refusal(503, 'SERVICE_UNAVAILABLE', 'previewInvitation'));

    await open(api.client);

    expect(await screen.findByRole('alert')).toHaveTextContent('We could not check');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(api.call).toHaveBeenCalledTimes(2);
    });
  });

  it('gives the refused sign-in its own words and no dead-end retry', async () => {
    await renderApp({ path: '/login-failed?code=INVITATION_INVALID', user: null });

    expect(await screen.findByRole('alert')).toHaveTextContent('invitation could not be used');
    expect(screen.queryByRole('button', { name: 'Sign in again' })).not.toBeInTheDocument();
  });
});
