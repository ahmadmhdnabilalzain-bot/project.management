/**
 * The last flush and shutdown of one provider (ADR-0018 O3). It never rejects and always ends: a
 * collector that is down or hangs must not turn a clean stop into a crash, or keep the hooks after
 * it from running.
 */
import { errorClass } from './scrub-failure.js';

/** Bound on flush and shutdown together, so a stuck backend cannot hold the process open. */
export const SHUTDOWN_TIMEOUT_MS = 5_000;

export interface StoppableProvider {
  forceFlush(options: { timeoutMillis: number }): Promise<void>;
  shutdown(): Promise<void>;
}

/** The SDK rejects with a list when several processors fail. */
const firstOf = (error: unknown): unknown => (Array.isArray(error) ? (error[0] as unknown) : error);

export interface FailureCounter {
  countFailure(signal: 'trace' | 'metric'): void;
  failuresOf(signal: 'trace' | 'metric'): number;
}

export async function stopProvider(
  signal: 'trace' | 'metric',
  provider: StoppableProvider,
  counter: FailureCounter,
): Promise<void> {
  const before = counter.failuresOf(signal);
  const failures: unknown[] = [];
  const keep = (error: unknown): void => {
    failures.push(firstOf(error));
  };
  const steps = async (): Promise<void> => {
    await provider.forceFlush({ timeoutMillis: SHUTDOWN_TIMEOUT_MS }).catch(keep);
    await provider.shutdown().catch(keep);
  };
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      keep(new ShutdownTimeoutError());
      resolve();
    }, SHUTDOWN_TIMEOUT_MS);
  });
  await Promise.race([steps(), deadline]);
  clearTimeout(timer);
  // The metric reader swallows a failed export: only the exporter's count shows it.
  const counted = counter.failuresOf(signal) > before;
  if (failures.length === 0 && !counted) {
    return;
  }
  if (!counted) {
    counter.countFailure(signal);
  }
  // The class only: a message can hold the collector's address.
  const reason = failures.length === 0 ? 'ExportFailed' : errorClass(failures[0]);
  process.emitWarning(
    `telemetry shutdown failed (${signal}, ${reason}); unsent data was dropped`,
    'TelemetryWarning',
  );
}

class ShutdownTimeoutError extends Error {}
