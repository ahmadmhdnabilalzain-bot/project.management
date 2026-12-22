/**
 * What the relay and the worker share: a redacting logger, a Valkey connection that cannot crash
 * the process, and a bounded shutdown on SIGTERM.
 */
import { Redis } from 'ioredis';
import { type DestinationStream, type Logger, type LoggerOptions, pino } from 'pino';
import type { ProcessConfig } from '../config/process-config.js';
import { sanitizeSerializedError, scrubLogObject } from '../platform/logging/sensitive-data.js';

/** `scheme://user:password@host`: the shared redactor does not cover credentials inside a URL. */
const URL_CREDENTIALS = /([a-z][a-z0-9+.-]*:\/\/)[^\s/@"']*@/gi;

function withoutUrlCredentials(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(URL_CREDENTIALS, '$1[redacted]@');
  }
  if (Array.isArray(value)) {
    return value.map(withoutUrlCredentials);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, withoutUrlCredentials(entry)]),
    );
  }
  return value;
}

export function createProcessLogger(
  config: Pick<ProcessConfig, 'logLevel' | 'version'>,
  service: 'relay' | 'worker',
  destination?: DestinationStream,
): Logger {
  const options: LoggerOptions = {
    level: config.logLevel,
    messageKey: 'message',
    base: { service, version: config.version },
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    formatters: {
      level: (label) => ({ level: label }),
      log: scrubLogObject,
    },
    serializers: {
      err: (error: Error) =>
        withoutUrlCredentials(sanitizeSerializedError(pino.stdSerializers.errWithCause(error))),
    },
  };
  return destination === undefined ? pino(options) : pino(options, destination);
}

/** The part of `process` used here, so tests need not signal or end the test run. */
export type ProcessHost = Pick<NodeJS.EventEmitter, 'on'> & { exit(code: number): void };

/** Node would print a raw stack. This keeps the one-JSON-object-per-line rule and still exits 1. */
export function failOnUnhandledRejection(logger: Logger, host: ProcessHost = process): void {
  host.on('unhandledRejection', (reason: unknown) => {
    logger.fatal({ err: reason, code: 'UNHANDLED_REJECTION' }, 'unhandled rejection');
    host.exit(1);
  });
}

/** An unhandled `error` event would end the process; ioredis reconnects by itself. */
export function connectValkey(
  url: string,
  options: { readonly maxRetriesPerRequest: number | null },
  logger: Logger,
): Redis {
  const connection = new Redis(url, { ...options });
  connection.on('error', (error) => {
    // The message can carry the connection string: only the class is logged.
    logger.warn({ code: 'VALKEY_CONNECTION_ERROR', cause: error.name }, 'Valkey connection error');
  });
  return connection;
}

/** One resource to release. Steps run in order; a failing one never skips the rest. */
export type ShutdownStep = readonly [name: string, release: () => unknown];

export async function releaseAll(steps: readonly ShutdownStep[], logger: Logger): Promise<boolean> {
  let clean = true;
  for (const [name, release] of steps) {
    try {
      await release();
    } catch (error) {
      clean = false;
      logger.error({ err: error, step: name }, 'shutdown step failed');
    }
  }
  return clean;
}

export interface RunningProcess {
  readonly healthPort: number;
  /** The single-tenant check to repeat while serving; null where the profile allows more (L-059). */
  readonly installationCheck: (() => Promise<void>) | null;
  /** Graceful stop. Resolves false when something could not be released cleanly. */
  stop(): Promise<boolean>;
}

/** Stops the process for a reason no signal carries, and exits 1. */
export type StopAsFailed = (reason: string) => void;

/**
 * Stops the process on SIGTERM or SIGINT, within `timeoutMs`. Work cut off by the deadline is
 * safe to repeat: outbox leases expire and BullMQ redelivers a stalled job.
 */
export function stopOnSignals(
  running: RunningProcess,
  {
    timeoutMs,
    logger,
    host = process,
  }: { readonly timeoutMs: number; readonly logger: Logger; readonly host?: ProcessHost },
): StopAsFailed {
  let stopping = false;
  const stop = (details: object, isFailure: boolean): void => {
    if (stopping) {
      return;
    }
    stopping = true;
    logger.info(details, 'stopping');
    setTimeout(() => {
      logger.error({ code: 'SHUTDOWN_TIMEOUT', timeoutMs }, 'shutdown timed out');
      host.exit(1);
    }, timeoutMs).unref();
    void running.stop().then((clean) => {
      host.exit(clean && !isFailure ? 0 : 1);
    });
  };
  const onSignal = (signal: NodeJS.Signals): void => {
    stop({ signal }, false);
  };
  host.on('SIGTERM', onSignal);
  host.on('SIGINT', onSignal);
  return (reason) => {
    stop({ reason }, true);
  };
}
