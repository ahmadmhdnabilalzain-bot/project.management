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
import { sanitizeSerializedError } from './sensitive-data.js';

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
    formatters: { level: (label) => ({ level: label }) },
    serializers: {
      err: (cause: Error) => sanitizeSerializedError(pino.stdSerializers.errWithCause(cause)),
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
