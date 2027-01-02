import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { storeKeys } from '../domain/keys.js';
import type { SessionStore } from '../ports/session-store.port.js';

const WINDOW_MS = 60_000;

export interface EndpointLimit {
  readonly perIp: number;
  readonly perClient: number | null;
}

/**
 * Per minute (ADR-0011 D11). The per-address limits fit a site office of about 100 people behind
 * one address. `perClient` is the tighter limit beside them: per session, or per sign-in
 * transaction on the callback.
 */
export const AUTH_LIMITS = {
  login: { perIp: 300, perClient: 5 },
  callback: { perIp: 300, perClient: 5 },
  stepUp: { perIp: 20, perClient: 3 },
  session: { perIp: 3_000, perClient: 60 },
  logout: { perIp: 200, perClient: 5 },
  sessions: { perIp: 300, perClient: 20 },
  revokeOne: { perIp: 200, perClient: 10 },
  revokeAll: { perIp: 100, perClient: 3 },
  // A whole company may arrive from one office address on its first day.
  invitationPreview: { perIp: 200, perClient: 10 },
  invitationStart: { perIp: 200, perClient: 5 },
  // The web reads these on every page change, two or three times when a page is loaded anew, so a
  // person who clicks quickly passes 60. The database answers them from an index.
  projects: { perIp: 3_000, perClient: 180 },
  organisation: { perIp: 300, perClient: 10 },
  // Every call comes from one address, the identity provider's, one per session it ends. Signing a
  // company or the realm out must not be throttled: a refused call is not sent again.
  backchannel: { perIp: 3_000, perClient: null },
  // The phone's public questions, counted before any token is read, so per address only: a bad
  // token costs a signature check. The first is asked when a phone is set up, the second each time
  // the app starts.
  mobileInstallation: { perIp: 300, perClient: null },
  mobileMe: { perIp: 600, perClient: null },
} as const satisfies Record<string, EndpointLimit>;
export type LimitedEndpoint = keyof typeof AUTH_LIMITS;

/** 429 with how long to wait; the controller turns `retryAfterSeconds` into the header. */
export class RateLimitedError extends DomainError {
  constructor(
    readonly retryAfterSeconds: number,
    readonly scope: 'ip' | 'client',
    readonly endpoint: LimitedEndpoint,
  ) {
    super(PROBLEM_CODES.rateLimited, 429, 'Too many requests. Try again shortly.');
  }
}

/**
 * Fixed 60-second windows counted in the session store, so replicas share state and the
 * limiter fails closed (a store error is a 503, never "allow") (ADR-0011 D11).
 */
export class RateLimiter {
  constructor(
    private readonly store: SessionStore,
    private readonly now: () => number = () => Date.now(),
    private readonly limits: Readonly<Record<LimitedEndpoint, EndpointLimit>> = AUTH_LIMITS,
  ) {}

  async check(
    endpoint: LimitedEndpoint,
    caller: { readonly ipHash: string; readonly clientId?: string },
  ): Promise<void> {
    const limit = this.limits[endpoint];
    const nowMs = this.now();
    const windowIndex = Math.floor(nowMs / WINDOW_MS);
    const expireAtMs = (windowIndex + 2) * WINDOW_MS;
    const retryAfter = Math.max(1, Math.ceil(((windowIndex + 1) * WINDOW_MS - nowMs) / 1000));

    const ipCount = await this.store.incrementWindow(
      storeKeys.rateWindow(endpoint, 'ip', caller.ipHash, windowIndex),
      expireAtMs,
    );
    if (ipCount > limit.perIp) {
      throw new RateLimitedError(retryAfter, 'ip', endpoint);
    }
    if (limit.perClient !== null && caller.clientId !== undefined) {
      const clientCount = await this.store.incrementWindow(
        storeKeys.rateWindow(endpoint, 'client', caller.clientId, windowIndex),
        expireAtMs,
      );
      if (clientCount > limit.perClient) {
        throw new RateLimitedError(retryAfter, 'client', endpoint);
      }
    }
  }
}
