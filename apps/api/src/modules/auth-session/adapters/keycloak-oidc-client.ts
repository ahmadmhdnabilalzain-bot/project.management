import type { Jwk } from '../domain/jwt.js';
import { type AccessTokenSubject, verifyAccessTokenClaims } from '../domain/access-token.js';
import { z } from 'zod';
import { type LogoutTokenClaims, verifyLogoutToken } from '../domain/logout-token.js';
import { JwtVerificationError, verifyRs256Jwt } from '../domain/jwt.js';
import {
  AccessTokenInvalidError,
  type AccessTokenVerifier,
  type IdentityClaims,
  type IdpLogoutResult,
  type TokenRefreshResult,
  IdTokenInvalidError,
  LogoutTokenInvalidError,
  SigningKeysUnavailableError,
  type OidcClient,
  TokenExchangeError,
} from '../ports/oidc-client.port.js';

const REQUEST_TIMEOUT_MS = 5_000;
const JWKS_TTL_MS = 10 * 60_000;
/** A token naming an unknown key may trigger one refetch, at most this often (key rotation, not an amplifier). */
const JWKS_MIN_REFETCH_MS = 60_000;
/** How long a failed key fetch is remembered. */
const KEY_FETCH_BACK_OFF_MS = 10_000;

export interface KeycloakOidcConfig {
  /** Realm URL, for example `https://idp.example/realms/pm`. Pinned: it is also the expected `iss`. */
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly clockLeewaySeconds: number;
}

/** The realm's own setting; used only when a response leaves `expires_in` out. */
const DEFAULT_ACCESS_TOKEN_SECONDS = 300;

const tokenResponseSchema = z.object({
  id_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().int().positive().default(DEFAULT_ACCESS_TOKEN_SECONDS),
});
const refreshResponseSchema = tokenResponseSchema.omit({ id_token: true });
const jwksSchema = z.object({ keys: z.array(z.record(z.string(), z.unknown())) });

/** Anything that is not a failed check happened while getting the keys. */
function reasonOf(error: unknown): string {
  return error instanceof JwtVerificationError ? error.reason : 'keys-unavailable';
}

type FetchLike = typeof fetch;
export interface KeycloakOidcDeps {
  readonly fetch?: FetchLike;
  readonly now?: () => number;
}

/**
 * Keycloak adapter for `OidcClient`. Endpoints derive from the pinned realm URL with
 * Keycloak's fixed paths, so no discovery document can redirect the flow elsewhere.
 */
export class KeycloakOidcClient implements OidcClient, AccessTokenVerifier {
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private jwks: { keys: Jwk[]; fetchedAt: number } | undefined;
  private fetchingKeys: Promise<Jwk[]> | undefined;
  private keyFailure: { at: number; cause: unknown } | undefined;

  constructor(
    private readonly config: KeycloakOidcConfig,
    deps: KeycloakOidcDeps = {},
  ) {
    this.fetchImpl = deps.fetch ?? fetch;
    this.now = deps.now ?? (() => Date.now());
  }

  private endpoint(name: 'auth' | 'token' | 'certs' | 'logout'): string {
    return `${this.config.issuer}/protocol/openid-connect/${name}`;
  }

  authorizationUrl(input: {
    state: string;
    nonce: string;
    codeChallenge: string;
    redirectUri: string;
    askAddress?: boolean | undefined;
    reauthenticate?: { readonly acr: string } | undefined;
    forceLogin?: boolean | undefined;
  }): string {
    const url = new URL(this.endpoint('auth'));
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: input.redirectUri,
      scope: input.askAddress === true ? 'openid email' : 'openid',
      state: input.state,
      nonce: input.nonce,
      code_challenge: input.codeChallenge,
      code_challenge_method: 'S256',
      // `max_age=0`: the provider asks for the credentials again, so `auth_time` is new.
      ...(input.reauthenticate === undefined
        ? {}
        : { max_age: '0', acr_values: input.reauthenticate.acr }),
      ...(input.forceLogin === true ? { prompt: 'login', max_age: '0' } : {}),
    }).toString();
    return url.toString();
  }

  async exchangeCode(input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<{ idToken: string; refreshToken: string; expiresInSeconds: number }> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint('token'), {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: input.code,
          redirect_uri: input.redirectUri,
          code_verifier: input.codeVerifier,
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
        }),
        // These requests carry the client secret or decide which keys are trusted.
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new TokenExchangeError('The token endpoint could not be reached.', { cause: error });
    }
    if (!response.ok) {
      throw new TokenExchangeError(`The token endpoint answered ${String(response.status)}.`);
    }
    const parsed = tokenResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) {
      throw new TokenExchangeError('The token response had no ID token or refresh token.');
    }
    return {
      idToken: parsed.data.id_token,
      refreshToken: parsed.data.refresh_token,
      expiresInSeconds: parsed.data.expires_in,
    };
  }

  async refresh(refreshToken: string): Promise<TokenRefreshResult> {
    try {
      const response = await this.fetchImpl(this.endpoint('token'), {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const body: unknown = await response.json().catch(() => null);
      if (
        response.status === 400 &&
        (body as { error?: unknown } | null)?.error === 'invalid_grant'
      ) {
        return { kind: 'invalid_grant' };
      }
      const parsed = refreshResponseSchema.safeParse(body);
      if (response.ok && parsed.success) {
        return {
          kind: 'ok',
          refreshToken: parsed.data.refresh_token,
          expiresInSeconds: parsed.data.expires_in,
        };
      }
      const code = (body as { error?: unknown } | null)?.error;
      return {
        kind: 'unavailable',
        status: response.status,
        ...(typeof code === 'string' ? { providerError: code.slice(0, 64) } : {}),
      };
    } catch (cause) {
      return { kind: 'unavailable', cause };
    }
  }

  async verifyIdToken(idToken: string, expected: { nonce: string }): Promise<IdentityClaims> {
    try {
      const claims = await this.withKeys((keys) =>
        verifyRs256Jwt(idToken, keys, { ...this.expectations(), nonce: expected.nonce }),
      );
      return {
        iss: claims.iss,
        sub: claims.sub,
        sid: claims.sid ?? null,
        acr: claims.acr ?? '0',
        amr: claims.amr ?? [],
        // A missing auth_time counts as the epoch (stale), never as `iat` or now: a token that does
        // not say when the user authenticated must not satisfy a recent-sign-in check.
        authTimeSeconds: claims.auth_time ?? 0,
        // An empty claim is no address.
        verifiedEmail:
          claims.email_verified === true && claims.email !== '' ? (claims.email ?? null) : null,
      };
    } catch (error) {
      throw new IdTokenInvalidError(reasonOf(error), { cause: error });
    }
  }

  async verifyLogoutToken(logoutToken: string): Promise<LogoutTokenClaims> {
    try {
      return await this.withKeys((keys) =>
        verifyLogoutToken(logoutToken, keys, this.expectations()),
      );
    } catch (error) {
      if (error instanceof SigningKeysUnavailableError) throw error;
      throw new LogoutTokenInvalidError(reasonOf(error), { cause: error });
    }
  }

  async verifyAccessToken(token: string, clientId: string): Promise<AccessTokenSubject> {
    try {
      return await this.withKeys((keys) =>
        verifyAccessTokenClaims(token, keys, { ...this.expectations(), clientId }),
      );
    } catch (error) {
      if (error instanceof SigningKeysUnavailableError) throw error;
      throw new AccessTokenInvalidError(reasonOf(error), { cause: error });
    }
  }

  private expectations() {
    return {
      issuer: this.config.issuer,
      audience: this.config.clientId,
      nowMs: this.now(),
      leewaySeconds: this.config.clockLeewaySeconds,
    };
  }

  /** Runs a check against the cached keys, fetching them again once for a key it does not know. */
  private async withKeys<T>(check: (keys: Jwk[]) => T): Promise<T> {
    try {
      return check(await this.keys(false));
    } catch (error) {
      if (!(error instanceof JwtVerificationError) || error.reason !== 'unknown-key') {
        throw error;
      }
      return check(await this.keys(true));
    }
  }

  async endIdpSession(refreshToken: string): Promise<IdpLogoutResult> {
    try {
      const response = await this.fetchImpl(this.endpoint('logout'), {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          refresh_token: refreshToken,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.status === 204 || response.status === 200) {
        return 'ended';
      }
      if (response.status === 400) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        return body?.error === 'invalid_grant' ? 'already_ended' : 'failed';
      }
      return 'failed';
    } catch {
      return 'failed';
    }
  }

  private async keys(forceRefetch: boolean): Promise<Jwk[]> {
    const cached = this.jwks;
    const age = cached === undefined ? Infinity : this.now() - cached.fetchedAt;
    if (
      cached !== undefined &&
      age < JWKS_TTL_MS &&
      !(forceRefetch && age >= JWKS_MIN_REFETCH_MS)
    ) {
      return cached.keys;
    }
    // One fetch at a time, and none for a while after one failed: a token naming an unknown key
    // must not let its sender make us call the provider at will.
    const failure = this.keyFailure;
    if (failure !== undefined && this.now() - failure.at < KEY_FETCH_BACK_OFF_MS) {
      throw new SigningKeysUnavailableError({ cause: failure.cause });
    }
    this.fetchingKeys ??= this.fetchKeys().finally(() => {
      this.fetchingKeys = undefined;
    });
    return this.fetchingKeys;
  }

  private async fetchKeys(): Promise<Jwk[]> {
    try {
      const response = await this.fetchImpl(this.endpoint('certs'), {
        headers: { accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`The key endpoint answered ${String(response.status)}.`);
      }
      const parsed = jwksSchema.parse(await response.json());
      const keys = parsed.keys.map((key) => key as Jwk);
      this.jwks = { keys, fetchedAt: this.now() };
      this.keyFailure = undefined;
      return keys;
    } catch (cause) {
      this.keyFailure = { at: this.now(), cause };
      throw new SigningKeysUnavailableError({ cause });
    }
  }
}
