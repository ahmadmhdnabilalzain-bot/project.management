import { CryptoError } from '../../crypto/crypto.errors.js';

/** The logger surface the audit CLI needs. A `pino` logger satisfies it. */
export interface CliLogger {
  error(object: Record<string, unknown>, message: string): void;
}

/**
 * Logs a failure as its error name and code only. Never the message, stack or cause:
 * configuration and driver errors can echo `DATABASE_URL` or another connection string,
 * and a log line must never carry one. A `CryptoError` also gives its `reason`, a fixed code
 * from a closed list, so that an operator sees why a key command refused.
 */
export function logFailure(logger: CliLogger, error: unknown, message: string): void {
  const name = error instanceof Error ? error.name : 'UnknownError';
  const code = (error as { code?: unknown } | null)?.code;
  logger.error(
    {
      errorName: name,
      ...(error instanceof CryptoError ? { errorReason: error.reason } : {}),
      ...(typeof code === 'string' || typeof code === 'number' ? { errorCode: code } : {}),
    },
    message,
  );
}
