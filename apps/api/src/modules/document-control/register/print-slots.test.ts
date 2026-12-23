import { describe, expect, it } from 'vitest';
import { printSlots } from './print-slots.js';

const gate = () => {
  let open!: () => void;
  const closed = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { closed, open };
};

describe('the print copies of one process', () => {
  it('are made one at a time, in the order asked', async () => {
    const run = printSlots(2);
    const first = gate();
    const order: string[] = [];

    const a = run(async () => {
      await first.closed;
      order.push('a');
    });
    const b = run(() => Promise.resolve(order.push('b')));
    await Promise.resolve();
    expect(order).toEqual([]);
    first.open();
    await Promise.all([a, b]);

    expect(order).toEqual(['a', 'b']);
  });

  it('refuse one more than may wait, and go on after a failure', async () => {
    const run = printSlots(1);
    const first = gate();
    const failing = run(async () => {
      await first.closed;
      throw new Error('broken');
    });
    const waiting = run(() => Promise.resolve('made'));

    await expect(run(() => Promise.resolve('too many'))).rejects.toMatchObject({ status: 503 });
    first.open();

    await expect(failing).rejects.toThrow('broken');
    await expect(waiting).resolves.toBe('made');
    await expect(run(() => Promise.resolve('later'))).resolves.toBe('later');
  });
});
