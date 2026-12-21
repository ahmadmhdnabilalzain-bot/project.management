import type { Clock } from '../../platform/events/clock.js';

export interface RateDecision {
  readonly allowed: boolean;
  /** Seconds until a request would be allowed again. 0 when allowed. */
  readonly retryAfterSeconds: number;
}

/**
 * Fixed-window counter per key (a device or an address): at most `limit` requests per `windowMs`. Per process.
 * The limit is per device, so one noisy device cannot starve the others.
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
