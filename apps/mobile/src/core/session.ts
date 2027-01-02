import { z } from 'zod';
import { isFor } from './audience';
import type { Installation } from './installation';
import type { Clock, Fetch, Store } from './ports';

const REFRESH_KEY = 'refresh-token';
/** A token this close to its end is replaced before it is used. */
const EXPIRY_MARGIN_MS = 30_000;

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number(),
});

export class SignedOutError extends Error {
  constructor() {
    super('The sign-in has ended.');
    this.name = 'SignedOutError';
  }
}

export class WrongAddressError extends SignedOutError {
  constructor() {
    super();
    this.message = 'The sign-in server does not know this address as its installation.';
    this.name = 'WrongAddressError';
  }
}

export class OfflineError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('No answer from the server.', options);
    this.name = 'OfflineError';
  }
}

/**
 * The sign-in of one installation. The refresh token stays in the keystore and the access token in
 * memory; only the issuer the installation named ever receives either.
 */
export class Session {
  private access: { token: string; until: number } | null = null;
  private refreshing: Promise<string> | null = null;
  /** Raised by `end`, so that an answer still on its way cannot sign the person in again. */
  private ended = 0;
  /** A new refresh token the keystore refused: the old one is spent, so this one is used. */
  private unsaved: string | null = null;
  /** Set by `signOut`, until somebody signs in again. */
  private leaving = false;

  constructor(
    private readonly deps: {
      readonly installation: Installation;
      readonly secrets: Store;
      readonly fetch: Fetch;
      readonly now: Clock;
      /** Called whenever the sign-in ends, so that nothing signed in stays on screen. */
      readonly ended?: () => void;
      /** Notes a refresh token this app drops, so that it is ended at the sign-in server too. */
      readonly leave?: (refreshToken: string) => Promise<void>;
      readonly report?: (message: string, error: unknown) => void;
    },
  ) {}

  async isSignedIn(): Promise<boolean> {
    return (await this.refreshToken()) !== null;
  }

  /** Trades the code the sign-in page returned for the first tokens. */
  async redeem(input: { code: string; codeVerifier: string; redirectUri: string }): Promise<void> {
    this.leaving = false;
    await this.ask({
      grant_type: 'authorization_code',
      code: input.code,
      code_verifier: input.codeVerifier,
      redirect_uri: input.redirectUri,
    });
  }

  async accessToken(): Promise<string> {
    if (this.leaving) throw new SignedOutError();
    const { access } = this;
    if (access !== null && access.until - EXPIRY_MARGIN_MS > this.deps.now()) return access.token;
    // One refresh at a time: the provider spends a refresh token on first use.
    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async refreshToken(): Promise<string | null> {
    const kept = this.unsaved ?? (await this.deps.secrets.read(REFRESH_KEY));
    // Empty is what is left where the keystore would not delete.
    return kept === '' ? null : kept;
  }

  private async refresh(): Promise<string> {
    // Before the first wait: a sign-out while the keystore answers must count.
    const asOf = this.ended;
    const refreshToken = await this.refreshToken();
    if (refreshToken === null || this.endedSince(asOf)) throw new SignedOutError();
    return this.ask({ grant_type: 'refresh_token', refresh_token: refreshToken }, asOf);
  }

  private async ask(form: Record<string, string>, asOf = this.ended): Promise<string> {
    const { installation, fetch, now } = this.deps;
    let response: Response;
    try {
      response = await fetch(`${installation.issuer}/protocol/openid-connect/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ ...form, client_id: installation.clientId }).toString(),
        redirect: 'error',
      });
    } catch (cause) {
      throw new OfflineError({ cause });
    }
    const body: unknown = await response.json().catch(() => null);
    if (
      response.status === 400 &&
      (body as { error?: unknown } | null)?.error === 'invalid_grant'
    ) {
      if (asOf === this.ended) await this.end();
      throw new SignedOutError();
    }
    const parsed = tokenSchema.safeParse(body);
    if (asOf !== this.ended) {
      // Signed out while this answer was on its way: what it brought must not stay alive.
      if (parsed.success) await this.drop(parsed.data.refresh_token);
      throw new SignedOutError();
    }
    // Anything else may pass: the refresh token is kept.
    if (!response.ok || !parsed.success) throw new OfflineError();
    // Before anything is kept or sent: this token must be meant for the address in use.
    if (!isFor(parsed.data.access_token, installation.origin)) {
      await this.drop(parsed.data.refresh_token);
      await this.end();
      throw new WrongAddressError();
    }
    await this.keepRefreshToken(parsed.data.refresh_token);
    // Signed out while the keystore was writing.
    if (this.endedSince(asOf)) {
      this.unsaved = null;
      await this.deps.secrets.remove(REFRESH_KEY);
      await this.drop(parsed.data.refresh_token);
      throw new SignedOutError();
    }
    this.access = {
      token: parsed.data.access_token,
      until: now() + parsed.data.expires_in * 1000,
    };
    return parsed.data.access_token;
  }

  private async keepRefreshToken(token: string): Promise<void> {
    try {
      await this.deps.secrets.write(REFRESH_KEY, token);
      this.unsaved = null;
    } catch (error) {
      this.unsaved = token;
      this.deps.report?.('The sign-in could not be stored', error);
    }
  }

  /** A method, so that the compiler does not assume nothing changed across an await. */
  private endedSince(asOf: number): boolean {
    return asOf !== this.ended;
  }

  /** The person leaves: the sign-in is to be ended at its server, not only forgotten here. */
  async signOut(): Promise<void> {
    // At once: no request goes out as this person while the rest happens, or after it.
    this.leaving = true;
    this.ended += 1;
    try {
      const refreshToken = await this.refreshToken();
      if (refreshToken !== null) await this.drop(refreshToken);
    } catch (error) {
      this.deps.report?.('The sign-in could not be read to be ended', error);
    }
    await this.end();
  }

  /** Never fails: nobody is kept signed in because a note could not be written. */
  private async drop(refreshToken: string): Promise<void> {
    try {
      await this.deps.leave?.(refreshToken);
    } catch (error) {
      this.deps.report?.('The sign-in could not be noted to be ended', error);
    }
  }

  /** A token the keystore will not delete is written over, so that no later start finds it. */
  private async forgetRefreshToken(): Promise<void> {
    try {
      await this.deps.secrets.remove(REFRESH_KEY);
    } catch (error) {
      this.deps.report?.('The sign-in could not be deleted', error);
      await this.deps.secrets.write(REFRESH_KEY, '');
    }
  }

  /** Forgets the tokens. Unsent work is not touched: it waits for the same person. */
  async end(): Promise<void> {
    this.ended += 1;
    this.access = null;
    this.unsaved = null;
    try {
      await this.forgetRefreshToken();
    } finally {
      // Whatever the keystore did, nothing signed in stays on screen.
      this.deps.ended?.();
    }
  }
}
