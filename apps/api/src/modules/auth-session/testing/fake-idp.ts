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
}

/**
 * A tiny stand-in for Keycloak for tests: it issues RS256 ID tokens, serves a JWKS
 * and answers the token and logout endpoints through an injected `fetch`. No network,
 * no live Keycloak. Keys are generated per instance, so nothing key-like is committed.
 */
export class FakeIdp {
  readonly refreshTokens = new Map<string, string>();
  readonly endedRefreshTokens: string[] = [];
  /** Requests received, in order, for assertions. */
  readonly requests: { url: string; body: URLSearchParams | null }[] = [];
  failTokenEndpoint = false;
  failLogoutWith: 'down' | 'invalid_grant' | null = null;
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
  }): string {
    const code = `code-${randomUUID()}`;
    this.codes.set(code, {
      nonce: input.nonce,
      challenge: input.challenge,
      sub: input.sub,
      sid: input.sid ?? `kc-${randomUUID()}`,
      authTime: input.authTime,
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

  /** Drop-in for `fetch`. */
  readonly fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body = init?.body instanceof URLSearchParams ? init.body : null;
    this.requests.push({ url, body });
    const json = (value: unknown, status = 200): Response =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });

    if (url.endsWith('/protocol/openid-connect/certs')) {
      return Promise.resolve(json({ keys: [this.jwk] }));
    }
    if (url.endsWith('/protocol/openid-connect/token')) {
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
      const refreshToken = `rt-${randomUUID()}`;
      this.refreshTokens.set(refreshToken, issued.sub);
      return Promise.resolve(
        json({
          id_token: this.mint({
            sub: issued.sub,
            nonce: issued.nonce,
            sid: issued.sid,
            ...(issued.authTime === 'omit'
              ? { overrides: { auth_time: undefined } }
              : issued.authTime === undefined
                ? {}
                : { authTime: issued.authTime }),
          }),
          refresh_token: refreshToken,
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
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return Promise.resolve(json({ error: 'not_found' }, 404));
  };
}
