import {
  type PendingReservation,
  type SessionStore,
  SessionStoreUnavailableError,
} from '../ports/session-store.port.js';

interface Entry {
  value: string;
  expireAtMs: number;
}

/**
 * An in-process `SessionStore` for unit tests and the demo of one process. It
 * follows the same rules as the Valkey adapter and the shared contract tests prove it.
 * `failWith` makes every call reject, to test the 503 path.
 */
export class InMemorySessionStore implements SessionStore {
  private readonly values = new Map<string, Entry>();
  private readonly sets = new Map<string, { members: Set<string>; expireAtMs: number }>();
  private readonly sortedSets = new Map<string, Map<string, number>>();
  private failure: Error | null = null;

  constructor(private readonly nowMs: () => number = () => Date.now()) {}

  /** Makes every following call fail (as if the store were down); `null` heals it. */
  failWith(error: Error | null): void {
    this.failure = error;
  }

  get size(): number {
    return this.values.size;
  }

  get(key: string): Promise<string | null> {
    return this.run(() => this.read(key));
  }

  getAndDelete(key: string): Promise<string | null> {
    return this.run(() => {
      const value = this.read(key);
      this.values.delete(key);
      return value;
    });
  }

  put(key: string, value: string, expireAtMs: number): Promise<void> {
    return this.run(() => {
      this.values.set(key, { value, expireAtMs });
    });
  }

  putIfAbsent(key: string, value: string, expireAtMs: number): Promise<boolean> {
    return this.run(() => {
      if (this.read(key) !== null) {
        return false;
      }
      this.values.set(key, { value, expireAtMs });
      return true;
    });
  }

  replaceIfExists(key: string, value: string, expireAtMs: number): Promise<boolean> {
    return this.run(() => {
      if (this.read(key) === null) {
        return false;
      }
      this.values.set(key, { value, expireAtMs });
      return true;
    });
  }

  replaceIfUnchanged(
    key: string,
    previous: string,
    value: string,
    expireAtMs: number,
  ): Promise<boolean> {
    return this.run(() => {
      if (this.read(key) !== previous) {
        return false;
      }
      this.values.set(key, { value, expireAtMs });
      return true;
    });
  }

  delete(keys: readonly string[]): Promise<number> {
    return this.run(() => {
      let removed = 0;
      for (const key of keys) {
        const existed = this.read(key) !== null || this.liveSet(key) !== undefined;
        if (this.values.delete(key) || this.sets.delete(key)) {
          removed += existed ? 1 : 0;
        }
      }
      return removed;
    });
  }

  setAdd(key: string, member: string, expireAtMs: number): Promise<void> {
    return this.run(() => {
      const existing = this.liveSet(key);
      if (existing === undefined) {
        this.sets.set(key, { members: new Set([member]), expireAtMs });
        return;
      }
      existing.members.add(member);
      existing.expireAtMs = Math.max(existing.expireAtMs, expireAtMs);
    });
  }

  setRemove(key: string, member: string): Promise<void> {
    return this.run(() => {
      const existing = this.liveSet(key);
      existing?.members.delete(member);
      if (existing?.members.size === 0) {
        this.sets.delete(key);
      }
    });
  }

  setMembers(key: string): Promise<string[]> {
    return this.run(() => [...(this.liveSet(key)?.members ?? [])]);
  }

  incrementWindow(key: string, expireAtMs: number): Promise<number> {
    return this.run(() => {
      const current = this.read(key);
      const next = current === null ? 1 : Number(current) + 1;
      this.values.set(key, {
        value: String(next),
        expireAtMs:
          current === null ? expireAtMs : (this.values.get(key)?.expireAtMs ?? expireAtMs),
      });
      return next;
    });
  }

  reservePendingLogin(input: {
    nowMs: number;
    member: string;
    expireAtMs: number;
    globalCap: number;
    ipCap: number;
    globalKey: string;
    ipKey: string;
  }): Promise<PendingReservation> {
    return this.run(() => {
      const global = this.sortedSet(input.globalKey);
      const perIp = this.sortedSet(input.ipKey);
      for (const set of [global, perIp]) {
        for (const [member, score] of set) {
          if (score <= input.nowMs) {
            set.delete(member);
          }
        }
      }
      if (global.size >= input.globalCap) {
        return 'global_full';
      }
      if (perIp.size >= input.ipCap) {
        return 'ip_full';
      }
      global.set(input.member, input.expireAtMs);
      perIp.set(input.member, input.expireAtMs);
      return 'reserved';
    });
  }

  releasePendingLogin(input: { member: string; globalKey: string; ipKey: string }): Promise<void> {
    return this.run(() => {
      this.sortedSet(input.globalKey).delete(input.member);
      this.sortedSet(input.ipKey).delete(input.member);
    });
  }

  private read(key: string): string | null {
    const entry = this.values.get(key);
    if (entry === undefined) {
      return null;
    }
    if (entry.expireAtMs <= this.nowMs()) {
      this.values.delete(key);
      return null;
    }
    return entry.value;
  }

  private liveSet(key: string): { members: Set<string>; expireAtMs: number } | undefined {
    const entry = this.sets.get(key);
    if (entry !== undefined && entry.expireAtMs <= this.nowMs()) {
      this.sets.delete(key);
      return undefined;
    }
    return entry;
  }

  private sortedSet(key: string): Map<string, number> {
    let set = this.sortedSets.get(key);
    if (set === undefined) {
      set = new Map();
      this.sortedSets.set(key, set);
    }
    return set;
  }

  private run<T>(operation: () => T): Promise<T> {
    if (this.failure !== null) {
      return Promise.reject(new SessionStoreUnavailableError({ cause: this.failure }));
    }
    return Promise.resolve(operation());
  }
}
