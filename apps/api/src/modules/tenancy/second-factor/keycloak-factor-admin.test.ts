import { describe, expect, it } from 'vitest';
import { FACTOR_REMOVED_DETAIL, keycloakFactorAdmin } from './keycloak-factor-admin.js';

const FACTORS = [
  { id: 'otp-1', type: 'otp' },
  { id: 'codes-1', type: 'recovery-authn-codes' },
];

/** A provider that holds two factors and refuses what `fails` names. */
function admin(fails: (method: string, url: string) => boolean) {
  const answer = (url: string, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET';
    if (fails(method, url)) return Promise.resolve(new Response(null, { status: 503 }));
    if (url.endsWith('/token')) return Promise.resolve(Response.json({ access_token: 't' }));
    if (url.endsWith('/credentials')) return Promise.resolve(Response.json(FACTORS));
    return Promise.resolve(new Response(null, { status: 204 }));
  };
  return keycloakFactorAdmin(
    {
      issuer: 'https://id.example.test/realms/pm',
      url: 'https://id.example.test',
      realm: 'pm',
      clientId: 'pm-identity-admin',
      clientSecret: 'x',
    },
    answer as typeof fetch,
  );
}

const reset = (fails: (method: string, url: string) => boolean) =>
  admin(fails).resetSecondFactor('subject', new AbortController().signal);

describe('a reset that fails', () => {
  it('says nothing was removed when the first removal fails', async () => {
    await expect(reset((method) => method === 'DELETE')).rejects.toMatchObject({
      code: 'RESET_PROVIDER_UNAVAILABLE',
      detail: undefined,
    });
  });

  it.each([
    ['the second removal', (_method: string, url: string) => url.endsWith('/codes-1')],
    ['the sign-out', (_method: string, url: string) => url.endsWith('/logout')],
  ])('says a factor is gone when %s fails', async (_step, fails) => {
    await expect(reset(fails)).rejects.toMatchObject({
      code: 'RESET_PROVIDER_UNAVAILABLE',
      retryable: true,
      detail: FACTOR_REMOVED_DETAIL,
    });
  });
});
