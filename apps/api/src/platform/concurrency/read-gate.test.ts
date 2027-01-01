import { describe, expect, it } from 'vitest';
import { ReadGate, ServiceBusyError } from './read-gate.js';

/** Work that ends when the test says so. */
function held() {
  let end: (failure?: Error) => void = () => undefined;
  const done = new Promise<void>((resolve, reject) => {
    end = (failure) => {
      if (failure) reject(failure);
      else resolve();
    };
  });
  return { done, end };
}

const gate = (waitMs = 5_000) => new ReadGate({ limit: 3, waitMs, retryAfterSeconds: 2 });
const turn = () => new Promise((resolve) => setImmediate(resolve));

describe('a few reads at a time', () => {
  it('runs three and lets the others wait, in the order they came', async () => {
    const reads = gate();
    const started: number[] = [];
    const works = [0, 1, 2, 3, 4].map(() => held());
    const all = works.map((work, at) =>
      reads.run(() => {
        started.push(at);
        return work.done;
      }),
    );

    await turn();
    expect(started).toEqual([0, 1, 2]);
    works[1]?.end();
    await turn();
    expect(started).toEqual([0, 1, 2, 3]);
    for (const work of works) work.end();
    await Promise.all(all);
    expect(started).toEqual([0, 1, 2, 3, 4]);
  });

  it('refuses one that waited too long, and says when to come back', async () => {
    const reads = gate(10);
    const works = [held(), held(), held()];
    const running = works.map((work) => reads.run(() => work.done));
    let ran = false;

    const refused = reads.run(() => {
      ran = true;
      return Promise.resolve();
    });

    await expect(refused).rejects.toThrow(ServiceBusyError);
    await expect(refused).rejects.toMatchObject({ status: 503, retryAfterSeconds: 2 });
    for (const work of works) work.end();
    await Promise.all(running);
    expect(ran).toBe(false);
  });

  it('frees the place of a read that failed', async () => {
    const reads = gate(10);
    for (const _ of [1, 2, 3, 4]) {
      await expect(reads.run(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
    }

    await expect(reads.run(() => Promise.resolve('through'))).resolves.toBe('through');
  });
});
