import type { Clock } from '../../platform/events/clock.js';

/**
 * The in-memory guards of the signed ingest path. All state is per API process: with more than one
 * replica a limit applies per replica and a replay can reach a second one, where the inbox key
 * (device, seq) still stops a double store.
 * TODO(valkey-platform-limiter): move these to the shared store with the platform limiter.
 */

export interface RateDecision {
  readonly allowed: boolean;
  /** Seconds until a request would be allowed again. 0 when allowed. */
  readonly retryAfterSeconds: number;
}

interface Window {
  readonly startMs: number;
  count: number;
}

/**
 * Fixed-window counter per key (a device or an address): at most `limit` requests per `windowMs`.
 * The map is kept in window-age order, so expiry and eviction only ever look at its front.
 */
export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, Window>();
  private nextSweepMs = 0;

  constructor(
    private readonly clock: Clock,
    private readonly limit: number,
    private readonly windowMs = 60_000,
    private readonly maxKeys = 50_000,
  ) {}

  /** Counts one request against `key`. */
  hit(key: string): RateDecision {
    const now = this.clock.now().getTime();
    this.sweep(now);
    const current = this.openWindow(key, now);
    if (current === undefined) {
      this.open(key, now);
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

  /** True when the next `hit` of `key` would be refused. Counts and allocates nothing. */
  exhausted(key: string): boolean {
    const current = this.openWindow(key, this.clock.now().getTime());
    return current !== undefined && current.count >= this.limit;
  }

  private openWindow(key: string, now: number): Window | undefined {
    const window = this.windows.get(key);
    return window !== undefined && now - window.startMs < this.windowMs ? window : undefined;
  }

  /** Starts a window at the young end of the map. Keys can be unauthenticated: the cap always holds. */
  private open(key: string, now: number): void {
    this.windows.delete(key);
    if (this.windows.size >= this.maxKeys) {
      const oldest = this.windows.keys().next();
      if (oldest.done !== true) {
        this.windows.delete(oldest.value);
      }
    }
    this.windows.set(key, { startMs: now, count: 1 });
  }

  /** Drops expired windows, at most once per `windowMs`. */
  private sweep(now: number): void {
    if (now < this.nextSweepMs) {
      return;
    }
    this.nextSweepMs = now + this.windowMs;
    for (const [key, window] of this.windows) {
      if (now - window.startMs < this.windowMs) {
        break;
      }
      this.windows.delete(key);
    }
  }
}

/** The first request of a key owns the answer and must end it exactly once. */
export interface FirstClaim<T> {
  readonly kind: 'first';
  /** Remembers the answer: identical requests get it until the entry expires. */
  settle(answer: T): void;
  /** Remembers a refusal that the same bytes would always get. */
  keepRefusal(error: unknown): void;
  /** Fails whoever is waiting and forgets the key, so a later retry is evaluated again. */
  release(error: unknown): void;
}

export type Claim<T> = FirstClaim<T> | { readonly kind: 'replay'; readonly answer: Promise<T> };

/**
 * A bounded, time-limited memory of requests already taken, with their answers. It holds an entry
 * from the moment the first request is claimed, so identical requests in flight share one answer.
 */
export class ReplayCache<T> {
  private readonly entries = new Map<string, { expiresMs: number; answer: Promise<T> }>();

  constructor(
    private readonly clock: Clock,
    private readonly ttlMs: number,
    private readonly maxEntries: number,
  ) {}

  claim(key: string): Claim<T> {
    const now = this.clock.now().getTime();
    this.prune(now);
    const seen = this.entries.get(key);
    if (seen !== undefined) {
      return { kind: 'replay', answer: seen.answer };
    }
    let resolve!: (answer: T) => void;
    let reject!: (error: unknown) => void;
    const answer = new Promise<T>((onAnswer, onError) => {
      resolve = onAnswer;
      reject = onError;
    });
    // Usually nobody waits; the refusal is thrown to the first caller by its own path.
    answer.catch(() => undefined);
    const entry = { expiresMs: now + this.ttlMs, answer };
    this.entries.set(key, entry);
    return {
      kind: 'first',
      settle: resolve,
      keepRefusal: reject,
      release: (error) => {
        if (this.entries.get(key) === entry) {
          this.entries.delete(key);
        }
        reject(error);
      },
    };
  }

  /** Entries are in insertion order, which is expiry order: only the front is ever looked at. */
  private prune(now: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.expiresMs > now && this.entries.size < this.maxEntries) {
        break;
      }
      this.entries.delete(key);
    }
  }
}

export interface Suppressed<T> {
  readonly context: T;
  readonly count: number;
}

/**
 * Counts what an audit throttle held back, to be reported once the throttle's window has closed.
 * Keys come only from registered devices, so the number of entries is bounded by the registry.
 */
export class SuppressedCounts<T> {
  private readonly pending = new Map<string, { context: T; count: number; closesMs: number }>();

  add(key: string, context: T, count: number, closesMs: number): void {
    const entry = this.pending.get(key);
    if (entry === undefined) {
      this.pending.set(key, { context, count, closesMs });
    } else {
      // The earliest close time stays, so a continuous flood cannot postpone the report.
      entry.count += count;
    }
  }

  /** Removes and returns every entry whose window has closed at `nowMs`. */
  takeClosed(nowMs: number): Suppressed<T>[] {
    const closed: Suppressed<T>[] = [];
    for (const [key, { context, count, closesMs }] of this.pending) {
      if (closesMs <= nowMs) {
        this.pending.delete(key);
        closed.push({ context, count });
      }
    }
    return closed;
  }
}
