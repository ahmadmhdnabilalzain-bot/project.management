/**
 * The one line a process writes when it cannot start. It runs before, or instead of, the
 * configured logger, so it needs nothing but the installation identity.
 */
import { type DestinationStream, pino } from 'pino';
import { readInstallationFromProcess } from '../../config/client-folder-config.js';
import { ConfigValidationError } from '../../config/index.js';
import type { InstallationIdentity } from '../../config/installation-config.js';
import type { ServiceName } from './log-base.js';
import { processLoggerOptions } from './process-logger-options.js';

export function reportStartupFailure(
  service: ServiceName,
  error: unknown,
  installation: InstallationIdentity = readInstallationFromProcess(),
  destination?: DestinationStream,
): void {
  const options = processLoggerOptions(service, installation, 'info');
  const logger = destination === undefined ? pino(options) : pino(options, destination);
  if (error instanceof ConfigValidationError) {
    // Names each variable and rule, never a value.
    logger.fatal({ code: 'CONFIG_INVALID' }, error.message);
  } else {
    logger.fatal({ code: 'STARTUP_FAILED', err: error }, 'startup failed');
  }
}
