import type { AccessTokenSubject } from '../domain/access-token.js';
import type { LogoutTokenClaims } from '../domain/logout-token.js';

/** Injection token for the OIDC client port. */
export const OIDC_CLIENT = 'AUTH_SESSION_OIDC_CLIENT';

export interface IdentityClaims {
  readonly iss: string;
  readonly sub: string;
  readonly sid: string | null;
  readonly acr: string;
  /** How the user authenticated; empty when the provider sends none. */
  readonly amr: readonly string[];
  /** Seconds since the epoch; 0 (stale) when the provider omits `auth_time`. */
  readonly authTimeSeconds: number;
  /** The `email` claim, only when the provider also says it has verified it. */
  readonly verifiedEmail: string | null;
}

/** `invalid_grant` is the provider's final answer; `unavailable` is anything that may pass. */
export type TokenRefreshResult =
  | { readonly kind: 'ok'; readonly refreshToken: string; readonly expiresInSeconds: number }
  | { readonly kind: 'invalid_grant' }
  | {
      readonly kind: 'unavailable';
      /** For the log: the HTTP status and OAuth error code, or the failure. Never the body. */
      readonly status?: number;
      readonly providerError?: string;
      readonly cause?: unknown;
    };

export type IdpLogoutResult = 'ended' | 'failed' | 'already_ended';

/** The provider answered, but not with a usable token response. */
export class TokenExchangeError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = 'TokenExchangeError';
  }
}

/** The provider's signing keys cannot be fetched, so no token can be judged just now. */
export class SigningKeysUnavailableError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super('The signing keys of the identity provider could not be fetched.', options);
    this.name = 'SigningKeysUnavailableError';
  }
}

/** A back-channel logout token failed validation. `reason` is for logs and audit only. */
export class LogoutTokenInvalidError extends Error {
  constructor(
    readonly reason: string,
    options?: { readonly cause?: unknown },
  ) {
    super(`Logout token invalid: ${reason}`, options);
    this.name = 'LogoutTokenInvalidError';
  }
}

/** The ID token failed validation (ADR-0011 D1 step 4). `reason` is for logs only. */
export class IdTokenInvalidError extends Error {
  constructor(
    readonly reason: string,
    options?: { readonly cause?: unknown },
  ) {
    super(`ID token invalid: ${reason}`, options);
    this.name = 'IdTokenInvalidError';
  }
}

/** Judges an access token that the phone app sends (ADR-0011 D8, ADR-0021). */
export interface AccessTokenVerifier {
  /**
   * The person the token names. Throws `AccessTokenInvalidError`, or `SigningKeysUnavailableError`
   * when no token can be judged just now.
   */
  verifyAccessToken(token: string, clientId: string): Promise<AccessTokenSubject>;
}

export class AccessTokenInvalidError extends Error {
  constructor(
    readonly reason: string,
    options?: { readonly cause?: unknown },
  ) {
    super(`Access token invalid: ${reason}`, options);
    this.name = 'AccessTokenInvalidError';
  }
}

/**
 * The browser-session module's view of the identity provider (Keycloak today): the
 * authorization-code flow with PKCE as a confidential client, and the server-to-server
 * logout of ADR-0011 D6. Endpoints and keys are pinned in configuration, never read
 * from a token or discovered from a response.
 */
export interface OidcClient {
  authorizationUrl(input: {
    readonly state: string;
    readonly nonce: string;
    readonly codeChallenge: string;
    readonly redirectUri: string;
    /** Ask for the person's address: only when an invitation is being accepted. */
    readonly askAddress?: boolean | undefined;
    /** Step-up: authenticate again, at this level, whatever the provider still remembers. */
    readonly reauthenticate?: { readonly acr: string } | undefined;
    /**
     * Show the sign-in form even to a browser the provider remembers, so that a person accepting an
     * invitation on a shared computer is not signed in as whoever was there before.
     */
    readonly forceLogin?: boolean | undefined;
  }): string;
  /** One attempt, explicit timeout, no retry: authorization codes are single use. */
  exchangeCode(input: {
    readonly code: string;
    readonly codeVerifier: string;
    readonly redirectUri: string;
  }): Promise<{
    readonly idToken: string;
    readonly refreshToken: string;
    /** Life of the access token issued with them. */
    readonly expiresInSeconds: number;
  }>;
  /** Spends the refresh token and returns its successor. One attempt, explicit timeout, never throws. */
  refresh(refreshToken: string): Promise<TokenRefreshResult>;
  /** Verifies signature, issuer, audience, expiry and nonce; returns the identity claims. */
  verifyIdToken(idToken: string, expected: { readonly nonce: string }): Promise<IdentityClaims>;
  /** Verifies a back-channel logout token; throws `LogoutTokenInvalidError` or `SigningKeysUnavailableError`. */
  verifyLogoutToken(logoutToken: string): Promise<LogoutTokenClaims>;
  /** The one place that calls the Keycloak logout endpoint (ADR-0011 D6 caveat). Never throws. */
  endIdpSession(refreshToken: string): Promise<IdpLogoutResult>;
}
