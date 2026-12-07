import {
  InMemoryWebStorage,
  UserManager,
  WebStorageStateStore,
  type User,
  type UserManagerSettings,
} from 'oidc-client-ts';
import type { AppConfig } from '../../config/env';

/**
 * OIDC Authorization Code flow with PKCE against Keycloak.
 *
 * Token handling rules (docs/ENGINEERING_STANDARDS.md §7):
 * - The signed-in user, including the access, refresh and ID tokens, lives in
 *   **memory only**. It is never written to localStorage, sessionStorage or a cookie.
 *   A page reload therefore starts a new sign-in, which Keycloak's own session
 *   cookie answers without asking for the password again.
 * - Silent renew is `automaticSilentRenew`: oidc-client-ts refreshes with the refresh
 *   token (a plain `fetch`, no hidden iframe) shortly before the access token expires.
 * - The only thing persisted is the short-lived sign-in *request* state (state,
 *   PKCE verifier, return path). It must survive the redirect to Keycloak, so it
 *   uses sessionStorage. It contains no token and is deleted when the callback completes.
 */
export interface OidcSettingsInput {
  readonly config: Pick<AppConfig, 'oidcAuthority' | 'oidcClientId'>;
  /** Browser origin, e.g. `http://127.0.0.1:5173`. */
  readonly origin: string;
  /** Storage for the sign-in request state only. Never tokens. */
  readonly requestStateStorage: Storage;
}

export function createOidcSettings({
  config,
  origin,
  requestStateStorage,
}: OidcSettingsInput): UserManagerSettings {
  return {
    authority: config.oidcAuthority,
    client_id: config.oidcClientId,
    redirect_uri: `${origin}/`,
    post_logout_redirect_uri: `${origin}/`,
    response_type: 'code', // PKCE (S256) is applied by oidc-client-ts for the code flow.
    scope: 'openid profile',
    loadUserInfo: false, // The ID token already carries the profile claims we show.
    automaticSilentRenew: true,
    monitorSession: false,
    userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
    stateStore: new WebStorageStateStore({ store: requestStateStorage }),
  };
}

export function createUserManager(input: OidcSettingsInput): UserManager {
  return new UserManager(createOidcSettings(input));
}

/** Current access token if there is a valid one; `undefined` means "not signed in". */
export async function currentAccessToken(
  manager: Pick<UserManager, 'getUser'>,
): Promise<string | undefined> {
  const user: User | null = await manager.getUser();
  return user && !user.expired ? user.access_token : undefined;
}
