import { EventEmitter } from 'node:events';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createProcessLogger,
  failOnUnhandledErrors,
  releaseAfterLoop,
  stopOnSignals,
} from './process-runtime.js';

const silent = pino({ level: 'silent' });

/** A stand-in for `process`: records the exit code instead of ending the test run. */
function fakeHost() {
  const events = new EventEmitter();
  const exit = vi.fn<(code: number) => void>();
  return Object.assign(events, { exit });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('stopping on a signal', () => {
  const stopping = (stop: () => Promise<boolean>) => {
    const host = fakeHost();
    stopOnSignals(
      { healthPort: 0, installationCheck: null, stop },
      { timeoutMs: 1_000, logger: silent, host },
    );
    host.emit('SIGTERM', 'SIGTERM');
    return host;
  };

  it.each([
    [true, 0],
    [false, 1],
  ])('exits after the stop finished (clean: %s) with %i', async (clean, code) => {
    const host = stopping(() => Promise.resolve(clean));
    await vi.advanceTimersByTimeAsync(0);

    expect(host.exit).toHaveBeenCalledExactlyOnceWith(code);
  });

  it('exits 1 at the deadline when the stop never finishes', async () => {
    const host = stopping(() => new Promise<boolean>(() => undefined));

    await vi.advanceTimersByTimeAsync(999);
    expect(host.exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(host.exit).toHaveBeenCalledExactlyOnceWith(1);
  });
});

describe('stopping for a reason no signal carries', () => {
  it('exits 1 even when the stop was clean, and stops only once', async () => {
    const host = fakeHost();
    const stop = vi.fn(() => Promise.resolve(true));
    const stopAsFailed = stopOnSignals(
      { healthPort: 0, installationCheck: null, stop },
      { timeoutMs: 1_000, logger: silent, host },
    );

    stopAsFailed('INSTALLATION_REFUSED');
    host.emit('SIGTERM', 'SIGTERM');
    await vi.advanceTimersByTimeAsync(0);

    expect(stop).toHaveBeenCalledTimes(1);
    expect(host.exit).toHaveBeenCalledExactlyOnceWith(1);
  });
});

const installation = { version: 'v1.4.2', client: 'acme-build', commit: 'abcdef1' };

describe('the process logger', () => {
  it('scrubs a message string and a message taken from an error', () => {
    const lines: string[] = [];
    const logger = createProcessLogger({ logLevel: 'info', ...installation }, 'worker', {
      write: (line: string) => {
        lines.push(line);
      },
    });

    logger.warn('lost redis://:hunter2@valkey');
    logger.error({ err: new Error('refused redis://:hunter2@valkey') });

    expect(lines).toHaveLength(2);
    expect(lines.join('')).not.toContain('hunter2');
  });
});

describe('an error nobody handled', () => {
  it.each([
    ['unhandledRejection', 'UNHANDLED_REJECTION'],
    ['uncaughtException', 'UNCAUGHT_EXCEPTION'],
  ])('%s is logged as one redacted JSON line and ends the process with 1', (event, code) => {
    const lines: string[] = [];
    const write = vi.spyOn(process.stdout, 'write');
    const logger = createProcessLogger({ logLevel: 'info', ...installation }, 'relay', {
      write: (line: string) => {
        lines.push(line);
      },
    });
    const host = fakeHost();
    failOnUnhandledErrors(logger, host);

    host.emit(event, new Error('redis://:hunter2@valkey:6379 refused'));

    expect(host.exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
      level: 'fatal',
      service: 'relay',
      ...installation,
      code,
    });
    expect(lines[0]).not.toContain('hunter2');
    expect(write).not.toHaveBeenCalled();
    write.mockRestore();
  });
});

describe('the process logger and values that are not plain strings', () => {
  const capture = () => {
    const lines: string[] = [];
    const logger = createProcessLogger({ logLevel: 'info', ...installation }, 'relay', {
      write: (line: string) => {
        lines.push(line);
      },
    });
    return { logger, lines };
  };
  const url = 'redis://:hunter2@valkey';
  class Target {
    readonly url = url;
  }

  it.each([
    ['a URL object', new URL('redis://:hunter2@valkey')],
    ['a class instance', new Target()],
    ['a Buffer', Buffer.from(url)],
    ['an object with toJSON', { toJSON: () => ({ url }) }],
  ])('scrubs %s', (_name, value) => {
    const { logger, lines } = capture();

    logger.info({ value }, 'connecting');
    logger.info('connecting %j', value);

    expect(lines.join('')).not.toContain('hunter2');
    // A Buffer is JSON-written as its byte values.
    expect(lines.join('')).not.toContain([...Buffer.from('hunter2')].join(','));
  });

  it('scrubs the bindings of a child logger and of its children', () => {
    const { logger, lines } = capture();

    logger.child({ url, iban: 'hunter2' }).child({ target: url }).info('connecting');

    expect(lines.join('')).not.toContain('hunter2');
  });
});

describe('releasing what a loop uses', () => {
  it('waits for the loop to end before it releases anything', async () => {
    const order: string[] = [];
    let endLoop = (): void => undefined;
    const loop = new Promise<void>((resolve) => {
      endLoop = () => {
        order.push('loop ended');
        resolve();
      };
    });
    const released = releaseAfterLoop(
      loop,
      [['database', () => order.push('database released')]],
      silent,
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual([]);
    endLoop();

    await expect(released).resolves.toBe(true);
    expect(order).toEqual(['loop ended', 'database released']);
  });
});
