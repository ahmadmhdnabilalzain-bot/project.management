import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstallationRefusedError, InstallationUnverifiedError } from './installation-guard.js';
import { watchInstallation } from './installation-watch.js';

const INTERVAL_MS = 1_000;

function watching(check: () => Promise<void>) {
  const logger = { error: vi.fn(), fatal: vi.fn() };
  const onRefused = vi.fn();
  const watch = watchInstallation({ check, logger, onRefused, intervalMs: INTERVAL_MS });
  return { watch, logger, onRefused };
}

const refusal = () => new InstallationRefusedError('INSTALLATION_HAS_MANY_TENANTS');

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('watchInstallation', () => {
  it('checks once per interval while the installation is in order', async () => {
    const check = vi.fn(() => Promise.resolve());
    const { onRefused } = watching(check);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);

    expect(check).toHaveBeenCalledTimes(3);
    expect(onRefused).not.toHaveBeenCalled();
  });

  it('refuses once, logs the code and stops asking', async () => {
    const check = vi.fn(() => Promise.reject(refusal()));
    const { logger, onRefused } = watching(check);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);

    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledTimes(1);
    expect(logger.fatal).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INSTALLATION_HAS_MANY_TENANTS' }),
      expect.stringContaining('more than one tenant'),
    );
  });

  it('logs a check that could not run and asks again', async () => {
    const check = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new InstallationUnverifiedError(new Error('down')))
      .mockRejectedValue(refusal());
    const { logger, onRefused } = watching(check);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(onRefused).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INSTALLATION_UNVERIFIED' }),
      expect.any(String),
    );
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);

    expect(onRefused).toHaveBeenCalledTimes(1);
  });

  it('never runs two checks at a time', async () => {
    const check = vi.fn(() => new Promise<void>(() => undefined));
    watching(check);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 5);

    expect(check).toHaveBeenCalledTimes(1);
  });

  it('does nothing after stop, also for a check already running', async () => {
    let fail: (error: Error) => void = () => undefined;
    const check = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
    );
    const { watch, onRefused } = watching(check);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);

    watch.stop();
    fail(refusal());
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);

    expect(onRefused).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledTimes(1);
  });
});
