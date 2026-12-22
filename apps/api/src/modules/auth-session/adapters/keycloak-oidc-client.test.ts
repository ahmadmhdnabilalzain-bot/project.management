import { describe, expect, it } from 'vitest';
import { FakeIdp } from '../testing/fake-idp.js';
import { IdTokenInvalidError, TokenExchangeError } from '../ports/oidc-client.port.js';
import { KeycloakOidcClient } from './keycloak-oidc-client.js';

const issuer = 'https://idp.example.test/realms/pm';
const clientId = 'pm-web';
const redirectUri = 'https://app.example.test/api/auth/callback';
const nowMs = Date.UTC(2026, 11, 7, 12, 0, 0);

function setup() {
  const idp = new FakeIdp({ issuer, clientId, now: () => nowMs });
  const client = new KeycloakOidcClient(
    { issuer, clientId, clientSecret: 'test-only-value', clockLeewaySeconds: 30 },
    { fetch: idp.fetch, now: () => nowMs },
  );
  return { idp, client };
}

describe('KeycloakOidcClient', () => {
  it('builds an authorization URL with PKCE S256, no offline_access and the pinned client', () => {
    const { client } = setup();
    const url = new URL(
      client.authorizationUrl({ state: 's', nonce: 'n', codeChallenge: 'c', redirectUri }),
    );

    expect(url.origin + url.pathname).toBe(`${issuer}/protocol/openid-connect/auth`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'openid',
      state: 's',
      nonce: 'n',
      code_challenge: 'c',
      code_challenge_method: 'S256',
    });
  });

  it('never follows a redirect from the identity provider', async () => {
    const idp = new FakeIdp({ issuer, clientId, now: () => nowMs });
    const redirects: (string | undefined)[] = [];
    const client = new KeycloakOidcClient(
      { issuer, clientId, clientSecret: 'test-only-value', clockLeewaySeconds: 30 },
      {
        fetch: (input, init) => {
          redirects.push(init?.redirect);
          return idp.fetch(input, init);
        },
        now: () => nowMs,
      },
    );
    const code = idp.issueCode({ sub: 'sub-1', nonce: 'n1', challenge: 'c' });

    const tokens = await client.exchangeCode({ code, codeVerifier: 'v', redirectUri });
    await client.verifyIdToken(tokens.idToken, { nonce: 'n1' });
    await client.endIdpSession(tokens.refreshToken);

    expect(redirects).toEqual(['error', 'error', 'error']);
  });

  it('exchanges a code with client authentication and the verifier, then verifies the ID token', async () => {
    const { idp, client } = setup();
    const code = idp.issueCode({ sub: 'sub-1', nonce: 'n1', challenge: 'c', sid: 'kc-1' });

    const tokens = await client.exchangeCode({ code, codeVerifier: 'v', redirectUri });
    const claims = await client.verifyIdToken(tokens.idToken, { nonce: 'n1' });

    expect(claims).toMatchObject({ iss: issuer, sub: 'sub-1', sid: 'kc-1', acr: '1' });
    const sent = idp.requests.find((r) => r.url.endsWith('/token'))?.body;
    expect(sent?.get('client_secret')).toBe('test-only-value');
    expect(sent?.get('code_verifier')).toBe('v');
  });

  it('refuses a code twice (single use) as a token exchange failure', async () => {
    const { idp, client } = setup();
    const code = idp.issueCode({ sub: 'sub-1', nonce: 'n1', challenge: 'c' });
    await client.exchangeCode({ code, codeVerifier: 'v', redirectUri });

    await expect(
      client.exchangeCode({ code, codeVerifier: 'v', redirectUri }),
    ).rejects.toBeInstanceOf(TokenExchangeError);
  });

  it('reports an unreachable token endpoint as a token exchange failure', async () => {
    const { idp, client } = setup();
    idp.failTokenEndpoint = true;
    await expect(
      client.exchangeCode({ code: 'x', codeVerifier: 'v', redirectUri }),
    ).rejects.toBeInstanceOf(TokenExchangeError);
  });

  it('refuses an ID token with the wrong nonce, issuer or audience', async () => {
    const { idp, client } = setup();
    await expect(
      client.verifyIdToken(idp.mint({ sub: 's', nonce: 'other' }), { nonce: 'n1' }),
    ).rejects.toMatchObject({ reason: 'nonce' });
    await expect(
      client.verifyIdToken(
        idp.mint({ sub: 's', nonce: 'n1', overrides: { iss: 'https://evil.test' } }),
        {
          nonce: 'n1',
        },
      ),
    ).rejects.toMatchObject({ reason: 'issuer' });
    await expect(
      client.verifyIdToken(idp.mint({ sub: 's', nonce: 'n1', overrides: { aud: 'other' } }), {
        nonce: 'n1',
      }),
    ).rejects.toBeInstanceOf(IdTokenInvalidError);
  });

  it('treats a missing auth_time as stale (0), never as the issue time or now', async () => {
    const { idp, client } = setup();
    const token = idp.mint({ sub: 's', nonce: 'n', overrides: { auth_time: undefined } });
    expect((await client.verifyIdToken(token, { nonce: 'n' })).authTimeSeconds).toBe(0);
  });

  it('fetches the signing keys once and caches them', async () => {
    const { idp, client } = setup();
    await client.verifyIdToken(idp.mint({ sub: 's', nonce: 'n' }), { nonce: 'n' });
    await client.verifyIdToken(idp.mint({ sub: 's', nonce: 'n' }), { nonce: 'n' });

    expect(idp.requests.filter((r) => r.url.endsWith('/certs'))).toHaveLength(1);
  });

  it('never accepts a key that arrives in the token itself', async () => {
    const { idp, client } = setup();
    const other = new FakeIdp({ issuer, clientId, now: () => nowMs });
    await expect(
      client.verifyIdToken(other.mint({ sub: 's', nonce: 'n' }), { nonce: 'n' }),
    ).rejects.toBeInstanceOf(IdTokenInvalidError);
    expect(idp.requests.length).toBeGreaterThan(0);
  });

  describe('endIdpSession', () => {
    it('reports ended, already_ended and failed', async () => {
      const { idp, client } = setup();
      expect(await client.endIdpSession('rt-1')).toBe('ended');
      expect(idp.endedRefreshTokens).toEqual(['rt-1']);

      idp.failLogoutWith = 'invalid_grant';
      expect(await client.endIdpSession('rt-2')).toBe('already_ended');

      idp.failLogoutWith = 'down';
      expect(await client.endIdpSession('rt-3')).toBe('failed');
    });
  });
});

describe('the signing keys', () => {
  it('are fetched once for two tokens that name an unknown key at once', async () => {
    const clock = { nowMs };
    const idp = new FakeIdp({ issuer, clientId, now: () => clock.nowMs });
    const client = new KeycloakOidcClient(
      { issuer, clientId, clientSecret: 'test-only-value', clockLeewaySeconds: 30 },
      { fetch: idp.fetch, now: () => clock.nowMs },
    );
    const certCalls = () => idp.requests.filter((r) => r.url.endsWith('/certs')).length;
    await client.verifyLogoutToken(idp.logoutToken({ sid: 'kc-known' }));
    // Old enough that an unknown key may trigger one refetch.
    clock.nowMs += 61_000;
    const unknown = () => idp.logoutToken({ sid: 'kc' }, { kid: 'rotated-away' });

    const outcomes = await Promise.allSettled([
      client.verifyLogoutToken(unknown()),
      client.verifyLogoutToken(unknown()),
    ]);

    expect(outcomes.map((o) => o.status)).toEqual(['rejected', 'rejected']);
    expect(certCalls()).toBe(2);
  });
});
