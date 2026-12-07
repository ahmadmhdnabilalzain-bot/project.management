/**
 * Structured client logger (docs/ENGINEERING_STANDARDS.md §5): one JSON object per
 * line with timestamp, level, service and message. It is the only module allowed
 * to touch `console`.
 *
 * Never pass tokens, passwords, names, emails or free text typed by a user as
 * context. Pass identifiers and error codes only.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogContext = Readonly<Record<string, unknown>>;

export interface LogSink {
  write(level: LogLevel, line: string): void;
}

export interface Logger {
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, context?: LogContext): void;
}

const SERVICE = 'pm-web';

const consoleSink: LogSink = {
  write(level, line) {
    /* eslint-disable no-console -- the sink is the single, deliberate console boundary. */
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else if (level === 'info') console.info(line);
    else console.debug(line);
    /* eslint-enable no-console */
  },
};

/** Serialises an error to its code, name and cause chain, never its stack, for safe logging. */
export function describeError(error: unknown): LogContext {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return {
      errorName: error.name,
      errorMessage: error.message,
      ...(typeof code === 'string' ? { errorCode: code } : {}),
      ...(error.cause === undefined ? {} : { cause: describeError(error.cause) }),
    };
  }
  return { errorMessage: String(error) };
}

export function createLogger(
  sink: LogSink = consoleSink,
  now: () => Date = () => new Date(),
): Logger {
  const log = (level: LogLevel, message: string, context: LogContext = {}): void => {
    sink.write(
      level,
      JSON.stringify({
        timestamp: now().toISOString(),
        level,
        service: SERVICE,
        message,
        ...context,
      }),
    );
  };
  return {
    debug: (message, context) => {
      log('debug', message, context);
    },
    info: (message, context) => {
      log('info', message, context);
    },
    warn: (message, context) => {
      log('warn', message, context);
    },
    error: (message, context) => {
      log('error', message, context);
    },
  };
}

export const logger: Logger = createLogger();
