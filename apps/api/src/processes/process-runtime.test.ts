import { EventEmitter } from 'node:events';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProcessLogger, failOnUnhandledRejection, stopOnSignals } from './process-runtime.js';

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
    stopOnSignals({ healthPort: 0, stop }, { timeoutMs: 1_000, logger: silent, host });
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

describe('the process logger', () => {
  it('scrubs a message string and a message taken from an error', () => {
    const lines: string[] = [];
    const logger = createProcessLogger({ logLevel: 'info', version: 'test' }, 'worker', {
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

describe('an unhandled rejection', () => {
  it('is logged as one redacted JSON line and ends the process with 1', () => {
    const lines: string[] = [];
    const write = vi.spyOn(process.stdout, 'write');
    const logger = createProcessLogger({ logLevel: 'info', version: 'test' }, 'relay', {
      write: (line: string) => {
        lines.push(line);
      },
    });
    const host = fakeHost();
    failOnUnhandledRejection(logger, host);

    host.emit('unhandledRejection', new Error('redis://:hunter2@valkey:6379 refused'));

    expect(host.exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
      level: 'fatal',
      code: 'UNHANDLED_REJECTION',
    });
    expect(lines[0]).not.toContain('hunter2');
    expect(write).not.toHaveBeenCalled();
    write.mockRestore();
  });
});
