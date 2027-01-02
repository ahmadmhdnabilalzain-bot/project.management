/**
 * Caller-side admission to the renderer: at most `concurrency` renders in flight and `queued`
 * waiting. Beyond that a caller is refused at once, so work never piles up in memory.
 */
import { rendererUnavailable } from './errors.js';

interface Waiter {
  readonly start: () => void;
}

export class RenderSlots {
  private active = 0;
  private readonly waiting: Waiter[] = [];

  constructor(
    private readonly concurrency: number,
    private readonly queued: number,
    /** What a caller is told when there is no room left to wait. */
    private readonly full: () => Error = () =>
      rendererUnavailable('The render queue is full', { retryable: true }),
  ) {}

  /** Runs `work` in a slot. A wait ends with the signal's reason when the signal aborts. */
  async run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    await this.acquire(signal);
    try {
      return await work();
    } finally {
      this.release();
    }
  }

  private acquire(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.active < this.concurrency) {
      this.active += 1;
      return Promise.resolve();
    }
    if (this.waiting.length >= this.queued) {
      return Promise.reject(this.full());
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        start: () => {
          signal.removeEventListener('abort', abort);
          resolve();
        },
      };
      const abort = (): void => {
        this.waiting.splice(this.waiting.indexOf(waiter), 1);
        reject(signal.reason as Error);
      };
      signal.addEventListener('abort', abort, { once: true });
      this.waiting.push(waiter);
    });
  }

  private release(): void {
    const next = this.waiting.shift();
    // The slot passes straight to the next waiter, so `active` does not change.
    if (next) next.start();
    else this.active -= 1;
  }
}
