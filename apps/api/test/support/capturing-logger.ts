import { Writable } from 'node:stream';
import { pino } from 'pino';
import { loadConfig } from '../../src/config/index.js';
import { createLoggerOptions } from '../../src/platform/logging/logger-options.js';

const baseEnvironment = {
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
  DEPLOYMENT_PROFILE: 'local', // not production: no object storage needed here
  APP_VERSION: '1.2.3',
  APP_COMMIT: 'abcdef1',
  CLIENT_NAME: 'acme-build',
};

/** A pino logger built from the production options that writes to memory, for asserting on log lines. */
export function createCapturingLogger(extraEnvironment: Record<string, string> = {}) {
  const config = loadConfig({ ...baseEnvironment, ...extraEnvironment });
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  // pino-http's Options extends pino's; the HTTP-only keys are ignored by plain pino.
  const logger = pino(createLoggerOptions(config), stream);
  const lastLine = (): Record<string, unknown> =>
    JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;
  /** The line as written, where a duplicate key would still show. */
  const lastRaw = (): string => lines.at(-1) ?? '';
  return { logger, lastLine, lastRaw };
}
