import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';

/** 503: too many of one heavy read are running. The client retries after `retryAfterSeconds`. */
export class ServiceBusyError extends DomainError {
  constructor(readonly retryAfterSeconds: number) {
    super(PROBLEM_CODES.serviceUnavailable, 503, 'Too many reads are running. Retry shortly.');
  }
}

export interface ReadGateOptions {
  /** How many run at the same time in this process. */
  readonly limit: number;
  /** How long a caller waits for its turn before it is refused. */
  readonly waitMs: number;
  readonly retryAfterSeconds: number;
}

/**
 * Lets a few of a heavy read run at once, so that the other reads keep their database
 * connections. The rest wait their turn, in order.
 */
export class ReadGate {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly options: ReadGateOptions) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    await this.enter();
    try {
      return await work();
    } finally {
      this.leave();
    }
  }

  private enter(): Promise<void> {
    if (this.running < this.options.limit) {
      this.running += 1;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const turn = (): void => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(turn), 1);
        reject(new ServiceBusyError(this.options.retryAfterSeconds));
      }, this.options.waitMs);
      this.waiting.push(turn);
    });
  }

  /** The place passes straight to the next in line, so a newcomer never takes it first. */
  private leave(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.running -= 1;
  }
}
