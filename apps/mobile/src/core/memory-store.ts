import type { Store } from './ports.js';

/** For tests, and the base of the web walk's store. */
export class MemoryStore implements Store {
  readonly entries = new Map<string, string>();

  read(key: string): Promise<string | null> {
    return Promise.resolve(this.entries.get(key) ?? null);
  }

  write(key: string, value: string): Promise<void> {
    this.entries.set(key, value);
    return Promise.resolve();
  }

  remove(key: string): Promise<void> {
    this.entries.delete(key);
    return Promise.resolve();
  }

  keys(prefix: string): Promise<string[]> {
    return Promise.resolve([...this.entries.keys()].filter((key) => key.startsWith(prefix)));
  }

  clear(): Promise<void> {
    this.entries.clear();
    return Promise.resolve();
  }
}
