import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';

/** 503: too many of one heavy read are running. The client retries after `retryAfterSeconds`. */
export class ServiceBusyError extends DomainError {
  constructor(readonly retryAfterSeconds: number) {
    super(PROBLEM_CODES.serviceUnavailable, 503, 'Too many reads are running. Retry shortly.');
  }
}

export interface ReadGateOptions {
  /** How many run at the same time for all readers together, in this process. */
  readonly limit: number;
  /** How many of them one reader may hold. */
  readonly limitPerReader: number;
  /** How long a caller waits for its turn before it is refused. */
  readonly waitMs: number;
  readonly retryAfterSeconds: number;
}

/** So many places, handed out in the order they were asked for. */
class Places {
  private taken = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly limit: number) {}

  get unused(): boolean {
    return this.taken === 0 && this.waiting.length === 0;
  }

  /** Resolves to `false` when no place came free within `waitMs`. */
  take(waitMs: number): Promise<boolean> {
    if (this.taken < this.limit) {
      this.taken += 1;
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const turn = (): void => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(turn), 1);
        resolve(false);
      }, waitMs);
      this.waiting.push(turn);
    });
  }

  /** The place passes straight to the next in line, so a newcomer never takes it first. */
  leave(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.taken -= 1;
  }
}

/**
 * Lets a few of a heavy read run at once, so that the other reads keep their database
 * connections. A reader first waits behind their own reads, so that one person's slow reads
 * never stand in another's way, and then for one of the places of the process.
 */
export class ReadGate {
  private readonly all: Places;
  private readonly byReader = new Map<string, Places>();

  constructor(private readonly options: ReadGateOptions) {
    this.all = new Places(options.limit);
  }

  /** How many readers have a read running or waiting. */
  get readers(): number {
    return this.byReader.size;
  }

  async run<T>(reader: string, work: () => Promise<T>): Promise<T> {
    const deadline = performance.now() + this.options.waitMs;
    let own = this.byReader.get(reader);
    if (own === undefined) {
      own = new Places(this.options.limitPerReader);
      this.byReader.set(reader, own);
    }
    try {
      return await this.through(own, deadline, () => this.through(this.all, deadline, work));
    } finally {
      if (own.unused) this.byReader.delete(reader);
    }
  }

  private async through<T>(places: Places, deadline: number, work: () => Promise<T>): Promise<T> {
    if (!(await places.take(Math.max(0, deadline - performance.now())))) {
      throw new ServiceBusyError(this.options.retryAfterSeconds);
    }
    try {
      return await work();
    } finally {
      places.leave();
    }
  }
}
