/**
 * What the relay and the worker share: a redacting logger, a Valkey connection that cannot crash
 * the process, and a bounded shutdown on SIGTERM.
 */
import { Redis } from 'ioredis';
import { pino, type Logger } from 'pino';
import type { ProcessConfig } from '../config/process-config.js';
import { sanitizeSerializedError, scrubLogObject } from '../platform/logging/sensitive-data.js';

export function createProcessLogger(
  config: Pick<ProcessConfig, 'logLevel' | 'version'>,
  service: 'relay' | 'worker',
): Logger {
  return pino({
    level: config.logLevel,
    messageKey: 'message',
    base: { service, version: config.version },
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    formatters: {
      level: (label) => ({ level: label }),
      log: scrubLogObject,
    },
    serializers: {
      err: (error: Error) => sanitizeSerializedError(pino.stdSerializers.errWithCause(error)),
    },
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
  /** Graceful stop. Resolves false when something could not be released cleanly. */
  stop(): Promise<boolean>;
}

/**
 * Stops the process on SIGTERM or SIGINT, within `timeoutMs`. Work cut off by the deadline is
 * safe to repeat: outbox leases expire and BullMQ redelivers a stalled job.
 */
export function stopOnSignals(
  running: RunningProcess,
  { timeoutMs, logger }: { readonly timeoutMs: number; readonly logger: Logger },
): void {
  let stopping = false;
  const stop = (signal: NodeJS.Signals): void => {
    if (stopping) {
      return;
    }
    stopping = true;
    logger.info({ signal }, 'stopping');
    setTimeout(() => {
      logger.error({ code: 'SHUTDOWN_TIMEOUT', timeoutMs }, 'shutdown timed out');
      process.exit(1);
    }, timeoutMs).unref();
    void running.stop().then((clean) => {
      process.exit(clean ? 0 : 1);
    });
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
