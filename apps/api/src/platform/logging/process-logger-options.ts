/**
 * The pino options of a logger that is not the API's request logger: the relay, the worker, and
 * the line any process writes when it cannot start or crashes. Same stamp and same redaction.
 */
import { type LoggerOptions, pino } from 'pino';
import type { InstallationIdentity } from '../../config/installation-config.js';
import { logStamp, type ServiceName } from './log-base.js';
import { LOG_REDACTED_PATHS } from './logger-options.js';
import {
  sanitizeSerializedError,
  scrubLogArguments,
  scrubLogLine,
  scrubLogObject,
  scrubValue,
} from './sensitive-data.js';
import { activeTraceFields } from './trace-fields.js';

export function processLoggerOptions(
  service: ServiceName,
  installation: InstallationIdentity,
  level: string,
): LoggerOptions {
  const stamp = logStamp(service, installation);
  return {
    level,
    messageKey: 'message',
    hooks: {
      logMethod(args, method) {
        method.apply(this, scrubLogArguments(args) as Parameters<typeof method>);
      },
      streamWrite: scrubLogLine,
    },
    base: stamp.base,
    mixin: activeTraceFields,
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    formatters: {
      level: (label) => ({ level: label }),
      log: (object) => stamp.reserve(scrubLogObject(object)),
    },
    redact: { paths: [...LOG_REDACTED_PATHS], censor: '[redacted]' },
    serializers: {
      ...stamp.serializers,
      req: scrubValue,
      res: scrubValue,
      err: (error: Error) => sanitizeSerializedError(pino.stdSerializers.errWithCause(error)),
    },
  };
}
