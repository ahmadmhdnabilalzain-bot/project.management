import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KeycloakOidcClient } from '../src/modules/auth-session/adapters/keycloak-oidc-client.js';
import {
  CLIENT_ID,
  type KeycloakFixture,
  REDIRECT_URI,
  startKeycloak,
} from './support/keycloak.js';

/** What the fake provider of the other tests assumes, checked against the real one. */
describe('KeycloakOidcClient against a real Keycloak', () => {
  let keycloak: KeycloakFixture | undefined;
  let client: KeycloakOidcClient;

  beforeAll(async () => {
    keycloak = await startKeycloak();
    client = new KeycloakOidcClient({
      issuer: keycloak.issuer,
      clientId: CLIENT_ID,
      clientSecret: keycloak.clientSecret,
      clockLeewaySeconds: 30,
    });
  }, 240_000);

  afterAll(async () => {
    // Unset when the start failed: the real error must show, not this one.
    await keycloak?.stop();
  });

  const provider = (): KeycloakFixture => {
    if (keycloak === undefined) throw new Error('Keycloak did not start');
    return keycloak;
  };
  /** The provider counts whole seconds, so a fresh five-minute token may report one less. */
  const fiveMinutes = (seconds: number) => {
    expect(seconds).toBeGreaterThanOrEqual(295);
    expect(seconds).toBeLessThanOrEqual(300);
  };

  async function signIn(
    options: {
      browser?: { authorize(url: string): Promise<string> };
      reauthenticate?: { acr: string };
    } = {},
  ) {
    const verifier = randomBytes(32).toString('base64url');
    const nonce = randomUUID();
    const code = await (options.browser ?? provider()).authorize(
      client.authorizationUrl({
        state: randomUUID(),
        nonce,
        codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
        redirectUri: REDIRECT_URI,
        reauthenticate: options.reauthenticate,
      }),
    );
    const tokens = await client.exchangeCode({
      code,
      codeVerifier: verifier,
      redirectUri: REDIRECT_URI,
    });
    const claims = await client.verifyIdToken(tokens.idToken, { nonce });
    return { ...tokens, claims };
  }

  it('signs in with a session id, a sign-in time and a five-minute access token', async () => {
    const { claims, expiresInSeconds } = await signIn();

    expect(claims.sid).not.toBeNull();
    expect(Math.abs(claims.authTimeSeconds - Date.now() / 1000)).toBeLessThan(60);
    fiveMinutes(expiresInSeconds);
  });

  it('authenticates again for a step-up, on the same session, and names the level', async () => {
    const browser = provider().browser();
    const first = await signIn({ browser });
    expect(first.claims.acr).toBe('pm-password');
    await new Promise((resolve) => setTimeout(resolve, 2_000));

    const stepped = await signIn({ browser, reauthenticate: { acr: 'pm-password' } });

    expect(stepped.claims.acr).toBe('pm-password');
    expect(stepped.claims.authTimeSeconds).toBeGreaterThan(first.claims.authTimeSeconds);
    expect(stepped.claims.sid).toBe(first.claims.sid);
  });

  // No second factor is set up, so the higher level is not granted: the callback must compare.
  it('does not claim a level the user did not reach', async () => {
    const { claims } = await signIn({ reauthenticate: { acr: 'pm-mfa' } });

    expect(claims.acr).not.toBe('pm-mfa');
  });

  it('keeps the old refresh token working after a sign-in on the same session is exchanged', async () => {
    const browser = provider().browser();
    const first = await signIn({ browser });

    await signIn({ browser, reauthenticate: { acr: 'pm-password' } });

    expect((await client.refresh(first.refreshToken)).kind).toBe('ok');
  });

  it('rotates the refresh token and refuses a spent one', async () => {
    const { refreshToken } = await signIn();

    const first = await client.refresh(refreshToken);
    expect(first.kind).toBe('ok');
    fiveMinutes(first.kind === 'ok' ? first.expiresInSeconds : 0);
    expect(first.kind === 'ok' && first.refreshToken !== refreshToken).toBe(true);
    expect(await client.refresh(refreshToken)).toEqual({ kind: 'invalid_grant' });
  });

  it('refuses a refresh and sends a valid logout token once an administrator ends the session', async () => {
    const { refreshToken, claims } = await signIn();

    await provider().endSession(claims.sid ?? '');

    const logout = await client.verifyLogoutToken(await provider().nextLogoutToken());
    expect(logout.sid).toBe(claims.sid);
    expect(await client.refresh(refreshToken)).toEqual({ kind: 'invalid_grant' });
  });
});
