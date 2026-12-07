import { User, type UserManager } from 'oidc-client-ts';
import { beforeEach, describe, expect, it } from 'vitest';
import { createOidcSettings, createUserManager, currentAccessToken } from './oidc';
import { returnToFromState, sanitizeReturnTo } from './return-to';

const SECRET_ACCESS = 'access-token-value-should-never-hit-storage';
const SECRET_REFRESH = 'refresh-token-value-should-never-hit-storage';
const SECRET_ID = 'id-token-value-should-never-hit-storage';

function manager() {
  return createUserManager({
    config: { oidcAuthority: 'http://127.0.0.1:8080/realms/pm-dev', oidcClientId: 'pm-web' },
    origin: 'http://127.0.0.1:5173',
    requestStateStorage: window.sessionStorage,
  });
}

function signedInUser(expiresInSeconds = 300): User {
  return new User({
    access_token: SECRET_ACCESS,
    refresh_token: SECRET_REFRESH,
    id_token: SECRET_ID,
    token_type: 'Bearer',
    scope: 'openid profile',
    profile: { sub: 'user-1', iss: 'x', aud: 'pm-web', exp: 0, iat: 0, name: 'Dev User' },
    expires_at: Math.floor(Date.now() / 1000) + expiresInSeconds,
  });
}

function dump(storage: Storage): Record<string, string | null> {
  return Object.fromEntries(
    Array.from({ length: storage.length }, (_, index) => {
      const key = storage.key(index) ?? '';
      return [key, storage.getItem(key)];
    }),
  );
}

function everythingInWebStorage(): string {
  return JSON.stringify(dump(window.localStorage)) + JSON.stringify(dump(window.sessionStorage));
}

describe('OIDC token storage', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    document.cookie = '';
  });

  it('never_writes_access_refresh_or_id_tokens_to_localStorage_or_sessionStorage', async () => {
    const userManager = manager();

    await userManager.storeUser(signedInUser());

    // The user really is stored (in memory) ...
    expect((await userManager.getUser())?.access_token).toBe(SECRET_ACCESS);
    // ... and nothing token-shaped reached any web storage or cookie.
    const persisted = everythingInWebStorage();
    for (const secret of [SECRET_ACCESS, SECRET_REFRESH, SECRET_ID]) {
      expect(persisted).not.toContain(secret);
    }
    expect(window.localStorage).toHaveLength(0);
    expect(window.sessionStorage).toHaveLength(0);
    expect(document.cookie).toBe('');
  });

  it('keeps_a_sign_in_request_out_of_localStorage_and_free_of_tokens', async () => {
    const userManager = manager();
    await userManager.settings.stateStore.set('request-1', '{"code_verifier":"pkce"}');

    expect(window.localStorage).toHaveLength(0);
    expect(window.sessionStorage.length).toBe(1);
    expect(everythingInWebStorage()).not.toContain('token');
  });

  it('configures_the_code_flow_with_silent_renew_and_no_user_info_call', () => {
    const settings = createOidcSettings({
      config: { oidcAuthority: 'http://127.0.0.1:8080/realms/pm-dev', oidcClientId: 'pm-web' },
      origin: 'http://127.0.0.1:5173',
      requestStateStorage: window.sessionStorage,
    });
    expect(settings).toMatchObject({
      response_type: 'code',
      automaticSilentRenew: true,
      redirect_uri: 'http://127.0.0.1:5173/',
      post_logout_redirect_uri: 'http://127.0.0.1:5173/',
    });
    expect(settings).not.toHaveProperty('client_secret');
  });
});

describe('currentAccessToken', () => {
  const managerReturning = (user: User | null) =>
    ({ getUser: () => Promise.resolve(user) }) as Pick<UserManager, 'getUser'>;

  it('returns_the_token_of_a_valid_user', async () => {
    expect(await currentAccessToken(managerReturning(signedInUser()))).toBe(SECRET_ACCESS);
  });

  it('returns_undefined_when_signed_out_or_expired', async () => {
    expect(await currentAccessToken(managerReturning(null))).toBeUndefined();
    expect(await currentAccessToken(managerReturning(signedInUser(-10)))).toBeUndefined();
  });
});

describe('sanitizeReturnTo', () => {
  it.each(['/', '/status', '/status?x=1#top', '/projects/1?tab=a#x'])(
    'round_trips_the_same_origin_path_%s',
    (path) => {
      expect(sanitizeReturnTo(path)).toBe(path);
    },
  );

  it.each(['/%2Fevil.example', '/%5Cevil.example'])(
    'keeps_the_encoded_path_%s_on_our_origin',
    (path) => {
      expect(sanitizeReturnTo(path)).toBe(path);
      expect(new URL(sanitizeReturnTo(path), 'http://app.test').origin).toBe('http://app.test');
    },
  );

  it.each([
    '/\t/evil.example',
    '/\n/evil.example',
    '/\r/evil.example',
    '/ /evil.example',
    'javascript:alert(1)',
    'https:evil.example',
    'https://evil.example/',
    '//evil.example',
    '/\\evil.example',
    'status',
    '',
    42,
    null,
    undefined,
  ])('rejects_%j', (value) => {
    expect(sanitizeReturnTo(value)).toBe('/');
  });

  it('reads_the_path_out_of_oidc_state', () => {
    expect(returnToFromState({ returnTo: '/status' })).toBe('/status');
    expect(returnToFromState({ returnTo: '//evil.example' })).toBe('/');
    expect(returnToFromState(undefined)).toBe('/');
  });
});
