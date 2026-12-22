/** Asks again while a process serves, since a second tenant can appear after it started. */
import { InstallationRefusedError } from './installation-guard.js';

/** The database blocks a second row itself; this only catches a restore or a manual change. */
export const INSTALLATION_CHECK_INTERVAL_MS = 5 * 60_000;

/** The part of a logger used here; pino and nestjs-pino both satisfy it. */
export interface InstallationLogger {
  error(details: object, message: string): void;
  fatal(details: object, message: string): void;
}

export interface InstallationWatchOptions {
  readonly check: () => Promise<void>;
  readonly logger: InstallationLogger;
  /** Called once, on a refusal. It must stop the process from serving. */
  readonly onRefused: () => void;
  readonly intervalMs?: number;
}

export interface InstallationWatch {
  stop(): void;
}

/**
 * Checks every interval until stopped or refused. A check that could not run is logged and tried
 * again: the database itself still refuses a second tenant meanwhile, and ending every process on
 * a short database outage would turn it into a restart loop.
 */
export function watchInstallation({
  check,
  logger,
  onRefused,
  intervalMs = INSTALLATION_CHECK_INTERVAL_MS,
}: InstallationWatchOptions): InstallationWatch {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  const schedule = (): void => {
    // One at a time: the next one is set only when this one has ended.
    timer = setTimeout(() => void run(), intervalMs);
    timer.unref();
  };
  const run = async (): Promise<void> => {
    try {
      await check();
    } catch (error) {
      if (stopped) {
        return;
      }
      if (error instanceof InstallationRefusedError) {
        stopped = true;
        logger.fatal({ code: error.code, err: error }, error.message);
        onRefused();
        return;
      }
      logger.error(
        { code: 'INSTALLATION_UNVERIFIED', err: error },
        'could not verify the installation; trying again',
      );
    }
    if (!stopped) {
      schedule();
    }
  };
  schedule();

  return {
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
