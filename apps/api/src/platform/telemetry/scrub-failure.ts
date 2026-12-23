/**
 * Reporting for a scrubber that threw (ADR-0018 OB-7: no silent failures). The span or batch is
 * dropped, and the failure is surfaced as a process warning, at most once per interval, naming
 * only the error CLASS. The message is never used: an error raised while scrubbing a value can
 * contain that value.
 */

export type ReportScrubFailure = (error: unknown) => void;

const DEFAULT_INTERVAL_MS = 60_000;

/** The class of an error and nothing of its message, which can echo a value or an address. */
export function errorClass(error: unknown): string {
  const name = error instanceof Error ? error.constructor.name : typeof error;
  return /^[A-Za-z0-9_$]{1,64}$/.test(name) ? name : 'Error';
}

export interface ScrubFailureReporterOptions {
  readonly now?: () => number;
  readonly emit?: (text: string) => void;
  readonly intervalMs?: number;
}

export function createScrubFailureReporter(
  options: ScrubFailureReporterOptions = {},
): ReportScrubFailure {
  const now = options.now ?? Date.now;
  const emit =
    options.emit ??
    ((text: string) => {
      process.emitWarning(text, 'TelemetryWarning');
    });
  const interval = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  let lastReport = Number.NEGATIVE_INFINITY;
  let suppressed = 0;
  return (error) => {
    const at = now();
    if (at - lastReport < interval) {
      suppressed += 1;
      return;
    }
    lastReport = at;
    const more = suppressed > 0 ? ` (${String(suppressed)} more since the last report)` : '';
    suppressed = 0;
    emit(
      `telemetry scrubbing failed (${errorClass(error)}); the data was dropped, not exported${more}`,
    );
  };
}

/** The reporter the exporters use unless a test passes its own. */
export const reportScrubFailure: ReportScrubFailure = createScrubFailureReporter();
