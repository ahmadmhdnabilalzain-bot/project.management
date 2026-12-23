import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';

export interface FakeIdpOptions {
  readonly issuer: string;
  readonly clientId: string;
  readonly now: () => number;
}

export interface MintInput {
  readonly sub: string;
  readonly nonce: string;
  readonly sid?: string;
  readonly acr?: string;
  readonly authTime?: number;
  readonly overrides?: Record<string, unknown>;
}

interface IssuedCode {
  readonly nonce: string;
  readonly challenge: string;
  readonly sub: string;
  readonly sid: string;
  readonly authTime: number | 'omit' | undefined;
  readonly acr?: string | undefined;
  readonly amr?: readonly string[] | undefined;
  readonly claims?: Readonly<Record<string, unknown>> | undefined;
}

/**
 * A tiny stand-in for Keycloak for tests: it issues RS256 ID tokens, serves a JWKS
 * and answers the token and logout endpoints through an injected `fetch`. No network,
 * no live Keycloak. Keys are generated per instance, so nothing key-like is committed.
 */
export class FakeIdp {
  readonly refreshTokens = new Map<string, string>();
  readonly endedRefreshTokens: string[] = [];
  /** The provider session of each sign-in, in order. */
  readonly issuedSids: string[] = [];
  /** Requests received, in order, for assertions. */
  readonly requests: { url: string; body: URLSearchParams | null; redirect?: string }[] = [];
  /** Called while the logout endpoint is still answering, as Keycloak posts its back-channel call. */
  onLogout: (() => Promise<unknown>) | null = null;
  failCertsEndpoint = false;
  private held: { arrived: () => void; released: Promise<void> } | null = null;
  failTokenEndpoint = false;
  failLogoutWith: 'down' | 'invalid_grant' | null = null;
  failRefreshWith: 'down' | 'server_error' | null = null;
  /** How long a refresh call takes, so that a test can overlap two of them. */
  refreshDelayMs = 0;
  private readonly codes = new Map<string, IssuedCode>();
  private readonly keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  private readonly kid = randomUUID();

  constructor(private readonly options: FakeIdpOptions) {}

  get jwk(): Record<string, unknown> {
    return {
      ...this.keys.publicKey.export({ format: 'jwk' }),
      kid: this.kid,
      alg: 'RS256',
      use: 'sig',
    };
  }

  /** What the browser would carry back after the user signs in: an authorization code. */
  issueCode(input: {
    sub: string;
    nonce: string;
    challenge: string;
    sid?: string;
    /** Seconds since the epoch; `'omit'` leaves `auth_time` out of the ID token. */
    authTime?: number | 'omit';
    acr?: string;
    amr?: readonly string[];
    /** More claims of the ID token, such as `email`. */
    claims?: Readonly<Record<string, unknown>>;
  }): string {
    const code = `code-${randomUUID()}`;
    this.codes.set(code, {
      nonce: input.nonce,
      challenge: input.challenge,
      sub: input.sub,
      sid: input.sid ?? `kc-${randomUUID()}`,
      authTime: input.authTime,
      acr: input.acr,
      amr: input.amr,
      claims: input.claims,
    });
    return code;
  }

  mint(input: MintInput): string {
    const nowS = Math.floor(this.options.now() / 1000);
    const head = Buffer.from(JSON.stringify({ alg: 'RS256', kid: this.kid, typ: 'JWT' })).toString(
      'base64url',
    );
    const body = Buffer.from(
      JSON.stringify({
        iss: this.options.issuer,
        aud: this.options.clientId,
        sub: input.sub,
        sid: input.sid ?? `kc-${randomUUID()}`,
        nonce: input.nonce,
        acr: input.acr ?? '1',
        auth_time: input.authTime ?? nowS,
        iat: nowS,
        exp: nowS + 300,
        ...input.overrides,
      }),
    ).toString('base64url');
    const signature = sign('RSA-SHA256', Buffer.from(`${head}.${body}`), this.keys.privateKey);
    return `${head}.${body}.${signature.toString('base64url')}`;
  }

  /** A back-channel logout token; a claim set to `undefined` in `claims` is left out. */
  logoutToken(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}): string {
    const nowS = Math.floor(this.options.now() / 1000);
    const head = Buffer.from(
      JSON.stringify({ alg: 'RS256', kid: this.kid, typ: 'logout+jwt', ...header }),
    ).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({
        iss: this.options.issuer,
        aud: this.options.clientId,
        iat: nowS,
        exp: nowS + 120,
        jti: randomUUID(),
        events: { 'http://schemas.openid.net/event/backchannel-logout': {} },
        ...claims,
      }),
    ).toString('base64url');
    const signature = sign('RSA-SHA256', Buffer.from(`${head}.${body}`), this.keys.privateKey);
    return `${head}.${body}.${signature.toString('base64url')}`;
  }

  /** The provider ends a session on its own: its refresh tokens stop working. */
  revokeAllRefreshTokens(): void {
    this.refreshTokens.clear();
  }

  private async refresh(
    body: URLSearchParams,
    json: (value: unknown, status?: number) => Response,
  ): Promise<Response> {
    if (this.refreshDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.refreshDelayMs));
    }
    if (this.failRefreshWith === 'down') {
      throw new Error('connection refused');
    }
    if (this.failRefreshWith === 'server_error') {
      return json({ error: 'server_error' }, 503);
    }
    const presented = body.get('refresh_token') ?? '';
    const owner = this.refreshTokens.get(presented);
    const ended = this.endedRefreshTokens.includes(presented);
    if (owner === undefined || ended || body.get('client_secret') === null) {
      return json({ error: 'invalid_grant' }, 400);
    }
    // Rotation: the presented token is spent.
    this.refreshTokens.delete(presented);
    const next = `rt-${randomUUID()}`;
    this.refreshTokens.set(next, owner);
    return json({ refresh_token: next, expires_in: 300, token_type: 'Bearer' });
  }

  /** Holds the answer of the next refresh: `arrived` resolves once it is made, `release` sends it. */
  holdRefresh(): { arrived: Promise<void>; release: () => void } {
    let arrive = (): void => undefined;
    let release = (): void => undefined;
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    this.held = { arrived: arrive, released };
    return { arrived, release };
  }

  /** Drop-in for `fetch`. */
  readonly fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body = init?.body instanceof URLSearchParams ? init.body : null;
    this.requests.push({ url, body, ...(init?.redirect ? { redirect: init.redirect } : {}) });
    const json = (value: unknown, status = 200): Response =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });

    if (url.endsWith('/protocol/openid-connect/certs')) {
      return this.failCertsEndpoint
        ? Promise.resolve(json({ error: 'server_error' }, 503))
        : Promise.resolve(json({ keys: [this.jwk] }));
    }
    if (url.endsWith('/protocol/openid-connect/token')) {
      if (body?.get('grant_type') === 'refresh_token') {
        const held = this.held;
        this.held = null;
        const answer = this.refresh(body, json);
        if (held === null) return answer;
        // The provider has done its part; only its answer is still on the way.
        return answer
          .finally(() => undefined)
          .then(async (response) => {
            held.arrived();
            await held.released;
            return response;
          });
      }
      if (this.failTokenEndpoint || body === null) {
        return Promise.resolve(json({ error: 'invalid_grant' }, 400));
      }
      const issued = this.codes.get(body.get('code') ?? '');
      this.codes.delete(body.get('code') ?? '');
      if (
        issued === undefined ||
        body.get('client_secret') === null ||
        body.get('code_verifier') === null
      ) {
        return Promise.resolve(json({ error: 'invalid_grant' }, 400));
      }
      this.issuedSids.push(issued.sid);
      const refreshToken = `rt-${randomUUID()}`;
      this.refreshTokens.set(refreshToken, issued.sub);
      return Promise.resolve(
        json({
          id_token: this.mint({
            sub: issued.sub,
            nonce: issued.nonce,
            sid: issued.sid,
            ...(issued.acr === undefined ? {} : { acr: issued.acr }),
            ...(issued.authTime === undefined || issued.authTime === 'omit'
              ? {}
              : { authTime: issued.authTime }),
            overrides: {
              ...(issued.amr === undefined ? {} : { amr: issued.amr }),
              ...(issued.authTime === 'omit' ? { auth_time: undefined } : {}),
              ...issued.claims,
            },
          }),
          refresh_token: refreshToken,
          expires_in: 300,
          token_type: 'Bearer',
        }),
      );
    }
    if (url.endsWith('/protocol/openid-connect/logout')) {
      if (this.failLogoutWith === 'down') {
        return Promise.reject(new Error('connection refused'));
      }
      if (this.failLogoutWith === 'invalid_grant') {
        return Promise.resolve(json({ error: 'invalid_grant' }, 400));
      }
      const token = body?.get('refresh_token') ?? '';
      this.endedRefreshTokens.push(token);
      return Promise.resolve(this.onLogout?.()).then(() => new Response(null, { status: 204 }));
    }
    return Promise.resolve(json({ error: 'not_found' }, 404));
  };
}
