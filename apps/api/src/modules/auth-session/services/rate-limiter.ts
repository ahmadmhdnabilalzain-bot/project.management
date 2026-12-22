import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { storeKeys } from '../domain/keys.js';
import type { SessionStore } from '../ports/session-store.port.js';

const WINDOW_MS = 60_000;

export interface EndpointLimit {
  readonly perIp: number;
  readonly perClient: number | null;
}

/** ADR-0011 D11 defaults, per minute. */
export const AUTH_LIMITS = {
  login: { perIp: 20, perClient: 5 },
  callback: { perIp: 30, perClient: 5 },
  session: { perIp: 300, perClient: 60 },
  logout: { perIp: 10, perClient: 5 },
  sessions: { perIp: 60, perClient: 20 },
  revokeOne: { perIp: 30, perClient: 10 },
  revokeAll: { perIp: 10, perClient: 3 },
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
