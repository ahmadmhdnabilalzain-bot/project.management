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
