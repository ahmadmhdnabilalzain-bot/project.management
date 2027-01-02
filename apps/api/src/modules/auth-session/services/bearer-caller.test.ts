import { describe, expect, it, vi } from 'vitest';
import { AccessTokenInvalidError, SigningKeysUnavailableError } from '../ports/oidc-client.port.js';
import { IdentityProviderUnavailableError, NotSignedInError } from './auth-errors.js';
import { BearerCallers } from './bearer-caller.js';

function callers(options: { tenants?: string[]; identity?: string | null; failure?: Error } = {}) {
  const { tenants = ['t1'], identity = 'i1', failure } = options;
  const verify = vi.fn(() =>
    failure === undefined
      ? Promise.resolve({ iss: 'https://id.example.test', sub: 's' })
      : Promise.reject(failure),
  );
  const warn = vi.fn();
  const subject = new BearerCallers({
    verifier: { verifyAccessToken: verify },
    clientId: 'pm-mobile',
    identities: {
      findIdentityId: () => Promise.resolve(identity),
      tenantsFor: () => Promise.resolve(tenants),
    },
    log: { warn },
  });
  const resolve = (headers: Record<string, string> = { authorization: 'Bearer a.b.c' }) =>
    subject.resolve(headers, 'request-1');
  return { resolve, verify, warn };
}

describe('who a phone token is', () => {
  it('is the identity, in the one tenant of the installation', async () => {
    await expect(callers().resolve()).resolves.toEqual({
      identityId: 'i1',
      activeTenantId: 't1',
    });
  });

  it.each(['bearer a.b.c', 'BEARER  a.b.c'])(
    'reads the scheme in any case, as HTTP has it (%j)',
    async (authorization) => {
      const { resolve } = callers();

      await expect(resolve({ authorization })).resolves.toMatchObject({ identityId: 'i1' });
    },
  );

  it('carries the company the request names, as a choice only', async () => {
    const caller = await callers().resolve({
      authorization: 'Bearer a.b.c',
      'x-pm-company': 'company-2',
    });

    expect(caller.activeOrganisationId).toBe('company-2');
  });

  it.each(['Basic abc', 'Bearer ', 'Bearer a.b', 'Bearer a.b.c d', 'Bearera.b.c'])(
    'asks no provider about the header %j',
    async (authorization) => {
      const { resolve, verify } = callers();

      await expect(resolve({ authorization })).rejects.toBeInstanceOf(NotSignedInError);
      expect(verify).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['nobody who ever signed in', { identity: null }],
    ['a person of no tenant', { tenants: [] }],
    ['a person of two tenants', { tenants: ['t1', 't2'] }],
  ])('refuses %s', async (_name, options) => {
    await expect(callers(options).resolve()).rejects.toBeInstanceOf(NotSignedInError);
  });

  it('logs why a token was refused, and never the token', async () => {
    const { resolve, warn } = callers({ failure: new AccessTokenInvalidError('audience') });

    await expect(resolve()).rejects.toBeInstanceOf(NotSignedInError);
    expect(warn).toHaveBeenCalledWith(
      { requestId: 'request-1', reason: 'audience' },
      expect.any(String),
    );
  });

  it('says the sign-in server is away, not that the person is signed out', async () => {
    const { resolve } = callers({ failure: new SigningKeysUnavailableError() });

    await expect(resolve()).rejects.toBeInstanceOf(IdentityProviderUnavailableError);
  });

  it('passes on a fault it does not know', async () => {
    const fault = new Error('broken');

    await expect(callers({ failure: fault }).resolve()).rejects.toBe(fault);
  });
});
