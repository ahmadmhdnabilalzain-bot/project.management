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
  let keycloak: KeycloakFixture;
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
    await keycloak.stop();
  });

  async function signIn() {
    const verifier = randomBytes(32).toString('base64url');
    const nonce = randomUUID();
    const code = await keycloak.authorize(
      client.authorizationUrl({
        state: randomUUID(),
        nonce,
        codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
        redirectUri: REDIRECT_URI,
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
    expect(expiresInSeconds).toBe(300);
  });

  it('rotates the refresh token and refuses a spent one', async () => {
    const { refreshToken } = await signIn();

    const first = await client.refresh(refreshToken);
    expect(first).toMatchObject({ kind: 'ok', expiresInSeconds: 300 });
    expect(first.kind === 'ok' && first.refreshToken !== refreshToken).toBe(true);
    expect(await client.refresh(refreshToken)).toEqual({ kind: 'invalid_grant' });
  });

  it('refuses a refresh and sends a valid logout token once an administrator ends the session', async () => {
    const { refreshToken, claims } = await signIn();

    await keycloak.endSession(claims.sid ?? '');

    const logout = await client.verifyLogoutToken(await keycloak.nextLogoutToken());
    expect(logout.sid).toBe(claims.sid);
    expect(await client.refresh(refreshToken)).toEqual({ kind: 'invalid_grant' });
  });
});
