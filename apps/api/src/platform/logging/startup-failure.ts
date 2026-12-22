/**
 * The one line a process writes when it cannot start. It runs before, or instead of, the
 * configured logger, so it needs nothing but the installation identity.
 */
import { type DestinationStream, type LoggerOptions, pino } from 'pino';
import { ConfigValidationError } from '../../config/index.js';
import {
  type InstallationIdentity,
  readInstallationFromProcess,
} from '../../config/installation-config.js';
import { logBase } from './log-base.js';
import { sanitizeSerializedError, scrubLogObject } from './sensitive-data.js';
import { withoutUrlCredentials } from './url-credentials.js';

export function reportStartupFailure(
  service: 'api' | 'relay' | 'worker',
  error: unknown,
  installation: InstallationIdentity = readInstallationFromProcess(),
  destination?: DestinationStream,
): void {
  const options: LoggerOptions = {
    messageKey: 'message',
    base: logBase(service, installation),
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    formatters: { level: (label) => ({ level: label }), log: scrubLogObject },
    serializers: {
      err: (cause: Error) =>
        withoutUrlCredentials(sanitizeSerializedError(pino.stdSerializers.errWithCause(cause))),
    },
  };
  const logger = destination === undefined ? pino(options) : pino(options, destination);
  if (error instanceof ConfigValidationError) {
    // Names each variable and rule, never a value.
    logger.fatal({ code: 'CONFIG_INVALID' }, error.message);
  } else {
    logger.fatal({ code: 'STARTUP_FAILED', err: error }, 'startup failed');
  }
}
