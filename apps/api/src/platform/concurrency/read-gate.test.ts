import { describe, expect, it, vi } from 'vitest';
import { ReadGate, ServiceBusyError } from './read-gate.js';

/** Reads that end when the test says so, and the order in which they started. */
function reads(gate: ReadGate) {
  const started: string[] = [];
  const ends = new Map<string, () => void>();
  const all: Promise<void>[] = [];
  return {
    started,
    start(reader: string, name: string) {
      const read = gate.run(reader, () => {
        started.push(name);
        return new Promise<void>((resolve) => ends.set(name, resolve));
      });
      all.push(read);
      return read;
    },
    async end(name: string) {
      ends.get(name)?.();
      await turn();
    },
    async endAll() {
      // The list grows while it is walked: each read that ends lets another start.
      for (const name of started) await this.end(name);
      await Promise.all(all);
    },
  };
}

const gate = (limits: Partial<{ limit: number; limitPerReader: number; waitMs: number }> = {}) =>
  new ReadGate({
    limit: 5,
    limitPerReader: 3,
    waitMs: 5_000,
    retryAfterSeconds: 2,
    ...limits,
  });
const turn = () => new Promise((resolve) => setImmediate(resolve));

describe('a few heavy reads at a time', () => {
  it('runs three of one reader and lets the others wait, in the order they came', async () => {
    const those = reads(gate());
    for (const name of ['a1', 'a2', 'a3', 'a4', 'a5']) void those.start('a', name);

    await turn();
    expect(those.started).toEqual(['a1', 'a2', 'a3']);
    await those.end('a2');
    expect(those.started).toEqual(['a1', 'a2', 'a3', 'a4']);
    await those.endAll();
    expect(those.started).toEqual(['a1', 'a2', 'a3', 'a4', 'a5']);
  });

  it('does not delay one reader for the slow reads of another', async () => {
    const those = reads(gate());
    for (const name of ['a1', 'a2', 'a3', 'a4']) void those.start('a', name);
    void those.start('b', 'b1');

    await turn();

    expect(those.started).toEqual(['a1', 'a2', 'a3', 'b1']);
    await those.endAll();
  });

  it('holds all readers together under the limit of the process', async () => {
    const those = reads(gate());
    for (const reader of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) void those.start(reader, reader);

    await turn();
    expect(those.started).toEqual(['a', 'b', 'c', 'd', 'e']);
    await those.end('c');
    expect(those.started).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    await those.endAll();
  });

  it('forgets a reader when their last read ends', async () => {
    const all = gate({ limit: 1, waitMs: 10 });
    const those = reads(all);
    void those.start('a', 'a1');
    const refusedByProcess = those.start('b', 'b1');
    await expect(refusedByProcess).rejects.toThrow(ServiceBusyError);
    expect(all.readers).toBe(1);

    await those.end('a1');

    expect(all.readers).toBe(0);
    // Its place in the process is free again, and the refused reader holds none of it.
    await expect(all.run('b', () => Promise.resolve('through'))).resolves.toBe('through');
    expect(all.readers).toBe(0);
  });

  it.each([
    ['their own earlier reads', 'a'],
    ['the reads of others', 'b'],
  ])('refuses one that waited too long behind %s, and says when to come back', async (_, who) => {
    const all = gate({ limit: 3, waitMs: 10 });
    const those = reads(all);
    for (const name of ['a1', 'a2', 'a3']) void those.start('a', name);

    const refused = all.run(who, () => Promise.resolve('ran'));

    await expect(refused).rejects.toMatchObject({ status: 503, retryAfterSeconds: 2 });
    for (const name of ['a1', 'a2', 'a3']) await those.end(name);
    await expect(all.run(who, () => Promise.resolve('through'))).resolves.toBe('through');
  });

  it('waits no longer than the one limit for both places together', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const all = gate({ limit: 1, limitPerReader: 1, waitMs: 60 });
      const those = reads(all);
      void those.start('a', 'a1');
      // Waits for the process until 60 ms.
      const first = expect(all.run('b', () => Promise.resolve())).rejects.toThrow(ServiceBusyError);
      await vi.advanceTimersByTimeAsync(30);
      // Waits behind the first until 60 ms, then for the process until 90 ms, not 120 ms.
      let refused = false;
      const second = all.run('b', () => Promise.resolve()).catch(() => (refused = true));

      await vi.advanceTimersByTimeAsync(59);
      expect(refused).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(refused).toBe(true);
      await Promise.all([first, second]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('frees the places of a read that failed', async () => {
    const all = gate({ limit: 3, waitMs: 10 });
    for (const _ of [1, 2, 3, 4]) {
      await expect(all.run('a', () => Promise.reject(new Error('no')))).rejects.toThrow('no');
    }

    await expect(all.run('a', () => Promise.resolve('through'))).resolves.toBe('through');
    expect(all.readers).toBe(0);
  });
});
