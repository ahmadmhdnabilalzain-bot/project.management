import { Redis } from 'ioredis';
import {
  type PendingReservation,
  type SessionStore,
  SessionStoreUnavailableError,
} from '../ports/session-store.port.js';

/** Fixed-window counter: INCR, and set the expiry only when the key was just created. */
const INCREMENT_WINDOW = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('PEXPIREAT', KEYS[1], ARGV[1]) end
return n`;

/** Compare and set: nothing is written unless the key still holds what the caller read. */
const REPLACE_IF_UNCHANGED = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'PXAT', ARGV[3])
return 1
`;

/** SADD, then raise the expiry to at least ARGV[2] (a persistent key reports -1, so it is set). */
const SET_ADD = `
redis.call('SADD', KEYS[1], ARGV[1])
local current = redis.call('PEXPIRETIME', KEYS[1])
if current < tonumber(ARGV[2]) then redis.call('PEXPIREAT', KEYS[1], ARGV[2]) end
return 1`;

/** Drops expired entries, refuses when a set is full, otherwise adds to both. Returns 0, 1 or 2. */
const RESERVE_PENDING = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[1])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[4]) then return 1 end
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[5]) then return 2 end
redis.call('ZADD', KEYS[1], ARGV[3], ARGV[2])
redis.call('ZADD', KEYS[2], ARGV[3], ARGV[2])
redis.call('PEXPIREAT', KEYS[2], ARGV[3])
return 0`;

/** Runs a command and converts any client failure into the one error callers handle. */
async function guarded<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw new SessionStoreUnavailableError({ cause: error });
  }
}

/**
 * `SessionStore` over a Redis-protocol server (Valkey or Redis). The server must run
 * `maxmemory-policy noeviction` and AOF (ADR-0011 provider requirements 2 and 3), so a
 * full store rejects writes instead of silently dropping sessions.
 */
export class ValkeySessionStore implements SessionStore {
  constructor(private readonly redis: Redis) {}

  static connect(url: string, onError: (error: Error) => void): ValkeySessionStore {
    const redis = new Redis(url, {
      // Fail fast: a request must not hang on a dead store (ADR-0011 D2 returns 503).
      maxRetriesPerRequest: 1,
      connectTimeout: 5_000,
      commandTimeout: 2_000,
      // Commands wait (bounded by commandTimeout) only until the first connection is ready.
      // After that a dropped connection fails fast, so an outage is a 503 and never a pile-up.
      enableOfflineQueue: true,
      lazyConnect: false,
    });
    redis.once('ready', () => {
      redis.options.enableOfflineQueue = false;
    });
    redis.on('error', onError);
    return new ValkeySessionStore(redis);
  }

  async quit(): Promise<void> {
    await this.redis.quit();
  }

  /**
   * Startup check of ADR-0011 provider requirement 2: the server must run `noeviction`, or a full
   * store would silently drop sessions. A different policy fails startup. If the provider blocks
   * `CONFIG` (some managed services do) the check cannot run: `onUnverifiable` receives the reason
   * and the operator must confirm the policy in the provider's console.
   */
  async assertNoEviction(onUnverifiable: (reason: string) => void): Promise<void> {
    let reply: unknown;
    try {
      reply = await this.redis.config('GET', 'maxmemory-policy');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Only a refusal to run CONFIG (a managed provider blocking it) downgrades to a warning.
      if (/NOPERM|unknown command/i.test(message)) {
        onUnverifiable(`CONFIG GET maxmemory-policy was refused: ${message}`);
        return;
      }
      throw new SessionStoreUnavailableError({ cause: error });
    }
    const policy = Array.isArray(reply) ? String(reply[1]) : String(reply);
    if (policy !== 'noeviction') {
      throw new Error(
        `The session Valkey runs maxmemory-policy "${policy}", but sessions require "noeviction": a full store would silently drop sessions (ADR-0011).`,
      );
    }
  }

  async ping(): Promise<void> {
    await guarded(() => this.redis.ping());
  }

  get(key: string): Promise<string | null> {
    return guarded(() => this.redis.get(key));
  }

  getAndDelete(key: string): Promise<string | null> {
    return guarded(() => this.redis.getdel(key));
  }

  async put(key: string, value: string, expireAtMs: number): Promise<void> {
    await guarded(() => this.redis.set(key, value, 'PXAT', expireAtMs));
  }

  async putIfAbsent(key: string, value: string, expireAtMs: number): Promise<boolean> {
    return (await guarded(() => this.redis.set(key, value, 'PXAT', expireAtMs, 'NX'))) === 'OK';
  }

  async replaceIfExists(key: string, value: string, expireAtMs: number): Promise<boolean> {
    return (await guarded(() => this.redis.set(key, value, 'PXAT', expireAtMs, 'XX'))) === 'OK';
  }

  async replaceIfUnchanged(
    key: string,
    previous: string,
    value: string,
    expireAtMs: number,
  ): Promise<boolean> {
    const written = await guarded(() =>
      this.redis.eval(REPLACE_IF_UNCHANGED, 1, key, previous, value, String(expireAtMs)),
    );
    return Number(written) === 1;
  }

  delete(keys: readonly string[]): Promise<number> {
    if (keys.length === 0) {
      return Promise.resolve(0);
    }
    return guarded(() => this.redis.del(...keys));
  }

  async setAdd(key: string, member: string, expireAtMs: number): Promise<void> {
    await guarded(() => this.redis.eval(SET_ADD, 1, key, member, String(expireAtMs)));
  }

  async setRemove(key: string, member: string): Promise<void> {
    await guarded(() => this.redis.srem(key, member));
  }

  setMembers(key: string): Promise<string[]> {
    return guarded(() => this.redis.smembers(key));
  }

  async incrementWindow(key: string, expireAtMs: number): Promise<number> {
    const count = await guarded(() =>
      this.redis.eval(INCREMENT_WINDOW, 1, key, String(expireAtMs)),
    );
    return Number(count);
  }

  async reservePendingLogin(input: {
    nowMs: number;
    member: string;
    expireAtMs: number;
    globalCap: number;
    ipCap: number;
    globalKey: string;
    ipKey: string;
  }): Promise<PendingReservation> {
    const result = await guarded(() =>
      this.redis.eval(
        RESERVE_PENDING,
        2,
        input.globalKey,
        input.ipKey,
        String(input.nowMs),
        input.member,
        String(input.expireAtMs),
        String(input.globalCap),
        String(input.ipCap),
      ),
    );
    return result === 0 ? 'reserved' : result === 1 ? 'global_full' : 'ip_full';
  }

  async releasePendingLogin(input: {
    member: string;
    globalKey: string;
    ipKey: string;
  }): Promise<void> {
    await guarded(async () => {
      await this.redis.zrem(input.globalKey, input.member);
      await this.redis.zrem(input.ipKey, input.member);
    });
  }
}
