import { describe, expect, it } from 'vitest';
import { keycloakFactorAdmin } from './keycloak-factor-admin.js';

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

/** Runs a reset and says what had happened when the caller was told a removal was starting. */
function reset(fails: (method: string, url: string) => boolean) {
  const calls: string[] = [];
  const run = admin((method, url) => {
    calls.push(method);
    return fails(method, url);
  }).resetSecondFactor('subject', new AbortController().signal, (found) => {
    calls.push('noted');
    return Promise.resolve(found);
  });
  return { run, calls };
}

describe('a reset at the provider', () => {
  it('has the removal noted before the first one is asked for', async () => {
    const { run, calls } = reset(() => false);
    await run;

    expect(calls.indexOf('noted')).toBeGreaterThan(-1);
    expect(calls.indexOf('noted')).toBeLessThan(calls.indexOf('DELETE'));
  });

  it('notes it even when the first removal is never answered well', async () => {
    const { run, calls } = reset((method) => method === 'DELETE');

    await expect(run).rejects.toMatchObject({ code: 'RESET_PROVIDER_UNAVAILABLE' });
    expect(calls).toContain('noted');
  });

  it('notes nothing when the factors cannot even be listed', async () => {
    const { run, calls } = reset((_method, url) => url.endsWith('/credentials'));

    await expect(run).rejects.toMatchObject({ code: 'RESET_PROVIDER_UNAVAILABLE' });
    expect(calls).not.toContain('noted');
  });

  it('removes nothing when the removal cannot be noted', async () => {
    const calls: string[] = [];
    const run = admin((method) => {
      calls.push(method);
      return false;
    }).resetSecondFactor('subject', new AbortController().signal, () =>
      Promise.reject(new Error('no database')),
    );

    await expect(run).rejects.toThrow('no database');
    expect(calls).not.toContain('DELETE');
  });

  it('removes what the caller chose, and nothing else that it found', async () => {
    const removed: string[] = [];
    await admin((method, url) => {
      if (method === 'DELETE') removed.push(url.slice(url.lastIndexOf('/') + 1));
      return false;
    }).resetSecondFactor('subject', new AbortController().signal, () =>
      Promise.resolve(['codes-1']),
    );

    expect(removed).toEqual(['codes-1']);
  });
});
