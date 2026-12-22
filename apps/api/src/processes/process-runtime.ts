/**
 * What the relay and the worker share: a redacting logger, a Valkey connection that cannot crash
 * the process, and a bounded shutdown on SIGTERM.
 */
import { Redis } from 'ioredis';
import { type DestinationStream, type Logger, type LoggerOptions, pino } from 'pino';
import type { ProcessConfig } from '../config/process-config.js';
import { LOG_REDACTED_PATHS } from '../platform/logging/logger-options.js';
import {
  sanitizeSerializedError,
  scrubLogArguments,
  scrubLogLine,
  scrubLogObject,
  scrubValue,
} from '../platform/logging/sensitive-data.js';

export function createProcessLogger(
  config: Pick<ProcessConfig, 'logLevel' | 'version'>,
  service: 'relay' | 'worker' | 'attachment-sweeper',
  destination?: DestinationStream,
): Logger {
  const options: LoggerOptions = {
    level: config.logLevel,
    messageKey: 'message',
    hooks: {
      logMethod(args, method) {
        method.apply(this, scrubLogArguments(args) as Parameters<typeof method>);
      },
      streamWrite: scrubLogLine,
    },
    base: { service, version: config.version },
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    formatters: {
      level: (label) => ({ level: label }),
      log: scrubLogObject,
    },
    redact: { paths: [...LOG_REDACTED_PATHS], censor: '[redacted]' },
    serializers: {
      req: scrubValue,
      res: scrubValue,
      err: (error: Error) => sanitizeSerializedError(pino.stdSerializers.errWithCause(error)),
    },
  };
  return scrubChildBindings(destination === undefined ? pino(options) : pino(options, destination));
}

/**
 * pino writes `logger.child({...})` bindings without running `formatters.log`. Children inherit
 * the method replaced here, so theirs are scrubbed too.
 */
function scrubChildBindings(logger: Logger): Logger {
  type Child = (this: Logger, bindings: object, ...rest: unknown[]) => Logger;
  const inherited = Reflect.get(logger, 'child') as unknown as Child;
  const child = function (this: Logger, bindings: Record<string, unknown>, ...rest: unknown[]) {
    return inherited.call(this, scrubLogObject(bindings), ...rest);
  };
  return Object.assign(logger, { child: child as unknown as Logger['child'] });
}

/** The part of `process` used here, so tests need not signal or end the test run. */
export type ProcessHost = Pick<NodeJS.EventEmitter, 'on'> & { exit(code: number): void };

/** Node would print a raw stack. This keeps the one-JSON-object-per-line rule and still exits 1. */
export function failOnUnhandledErrors(logger: Logger, host: ProcessHost = process): void {
  host.on('unhandledRejection', (reason: unknown) => {
    logger.fatal({ err: reason, code: 'UNHANDLED_REJECTION' }, 'unhandled rejection');
    host.exit(1);
  });
  host.on('uncaughtException', (error: unknown) => {
    logger.fatal({ err: error, code: 'UNCAUGHT_EXCEPTION' }, 'uncaught exception');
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

/** Stops in order: the loop first, so nothing it still uses is released under it. */
export function releaseAfterLoop(
  loop: Promise<unknown>,
  steps: readonly ShutdownStep[],
  logger: Logger,
): Promise<boolean> {
  return releaseAll([['loop', () => loop], ...steps], logger);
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
