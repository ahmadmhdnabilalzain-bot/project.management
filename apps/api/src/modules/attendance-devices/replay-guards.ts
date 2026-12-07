import type { Clock } from '../../platform/events/clock.js';

/**
 * Remembers request nonces for a while, so a captured signed request cannot be re-sent inside the
 * signature window (ADR-0010 TH-4). Held in memory of one API process: a replay that reaches a
 * second instance is still harmless, because ingest is idempotent on (device, seq). A shared
 * store (Valkey) replaces this when the platform rate-limit and replay store lands.
 */
export class NonceCache {
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly clock: Clock,
    /** Remember at least twice the signature window (ADR-0010 D1). */
    private readonly ttlMs: number,
    private readonly maxEntries = 100_000,
  ) {}

  /** True the first time `nonce` is seen for `deviceId`, false for a replay. Records it. */
  checkAndRemember(deviceId: string, nonce: string): boolean {
    const now = this.clock.now().getTime();
    this.evictExpired(now);
    const key = `${deviceId}:${nonce}`;
    if (this.seen.has(key)) {
      return false;
    }
    if (this.seen.size >= this.maxEntries) {
      // Bounded memory: drop the oldest entry (Map keeps insertion order).
      const oldest = this.seen.keys().next();
      if (oldest.done !== true) {
        this.seen.delete(oldest.value);
      }
    }
    this.seen.set(key, now + this.ttlMs);
    return true;
  }

  private evictExpired(now: number): void {
    for (const [key, expiresAt] of this.seen) {
      if (expiresAt > now) {
        // Insertion order is also expiry order (constant ttl), so the first live entry ends the scan.
        return;
      }
      this.seen.delete(key);
    }
  }
}

export interface RateDecision {
  readonly allowed: boolean;
  /** Seconds until a request would be allowed again. 0 when allowed. */
  readonly retryAfterSeconds: number;
}

/**
 * Fixed-window counter per key (a device): at most `limit` requests per `windowMs`. Per process,
 * like `NonceCache`. The limit is per device, so one noisy device cannot starve the others.
 */
export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, { startMs: number; count: number }>();

  constructor(
    private readonly clock: Clock,
    private readonly limit: number,
    private readonly windowMs = 60_000,
    private readonly maxKeys = 50_000,
  ) {}

  hit(key: string): RateDecision {
    const now = this.clock.now().getTime();
    const current = this.windows.get(key);
    if (current === undefined || now - current.startMs >= this.windowMs) {
      this.prune(now);
      this.windows.set(key, { startMs: now, count: 1 });
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (current.count >= this.limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((current.startMs + this.windowMs - now) / 1_000)),
      };
    }
    current.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }

  /** Drops expired windows, then evicts the oldest until there is room: the map never exceeds `maxKeys`. */
  private prune(now: number): void {
    if (this.windows.size < this.maxKeys) {
      return;
    }
    for (const [key, window] of this.windows) {
      if (now - window.startMs >= this.windowMs) {
        this.windows.delete(key);
      }
    }
    // Keys can come from unauthenticated callers: the cap holds even when nothing has expired.
    for (const key of this.windows.keys()) {
      if (this.windows.size < this.maxKeys) {
        break;
      }
      this.windows.delete(key);
    }
  }
}
