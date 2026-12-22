import { describe, expect, it } from 'vitest';
import { RenderSlots } from './render-slots.js';

const never = new AbortController().signal;

function gate(): { promise: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe('render slots', () => {
  it('runs_no_more_than_the_limit_at_once_and_serves_waiters_in_order', async () => {
    const slots = new RenderSlots(2, 10);
    const started: number[] = [];
    const gates = [gate(), gate(), gate(), gate()];
    const runs = gates.map((held, i) =>
      slots.run(never, () => {
        started.push(i);
        return held.promise;
      }),
    );
    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    gates[0]?.open();
    await runs[0];
    expect(started).toEqual([0, 1, 2]);
    for (const held of gates) held.open();
    await Promise.all(runs);
    expect(started).toEqual([0, 1, 2, 3]);
  });

  it('gives_the_slot_back_when_the_work_fails', async () => {
    const slots = new RenderSlots(1, 0);
    await expect(slots.run(never, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(slots.run(never, () => Promise.resolve('next'))).resolves.toBe('next');
  });

  it('drops_a_waiter_whose_signal_aborts_without_losing_the_slot', async () => {
    const slots = new RenderSlots(1, 1);
    const held = gate();
    const first = slots.run(never, () => held.promise);
    const controller = new AbortController();
    const waiting = slots.run(controller.signal, () => Promise.resolve('ran'));
    controller.abort(new Error('gave up'));
    await expect(waiting).rejects.toThrow('gave up');
    held.open();
    await first;
    await expect(slots.run(never, () => Promise.resolve('next'))).resolves.toBe('next');
  });
});
