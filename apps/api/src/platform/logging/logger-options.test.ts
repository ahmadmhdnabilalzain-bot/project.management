import { Writable } from 'node:stream';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../config/index.js';
import { runWithRequestContext, runWithTenantContext } from '../context/request-context.js';
import { createLoggerOptions } from './logger-options.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
  APP_VERSION: '1.2.3',
});

function createCapturingLogger() {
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
  return { logger, lastLine };
}

describe('logger options', () => {
  it('emits the standard fields: ISO UTC timestamp, level label, service, version and message', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info('hello');

    const line = lastLine();
    expect(line).toMatchObject({
      level: 'info',
      service: 'api',
      version: '1.2.3',
      message: 'hello',
    });
    expect(line['timestamp']).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('adds requestId to every line logged inside a request context', () => {
    const { logger, lastLine } = createCapturingLogger();

    runWithRequestContext({ requestId: 'req-42' }, () => {
      logger.info('inside');
    });

    expect(lastLine()).toMatchObject({ requestId: 'req-42' });
    expect(lastLine()).not.toHaveProperty('tenantId');
  });

  it('adds tenantId once a tenant context exists, keeping the requestId', () => {
    const { logger, lastLine } = createCapturingLogger();

    runWithRequestContext({ requestId: 'req-42' }, () => {
      runWithTenantContext('11111111-1111-4111-8111-111111111111', () => {
        logger.info('scoped');
      });
    });

    expect(lastLine()).toMatchObject({
      requestId: 'req-42',
      tenantId: '11111111-1111-4111-8111-111111111111',
    });
  });

  it('omits request fields outside any request', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info('startup');

    expect(lastLine()).not.toHaveProperty('requestId');
  });

  it('redacts credentials in logged objects', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info(
      { req: { headers: { authorization: 'Bearer abc' } }, user: { password: 'hunter2' } },
      'x',
    );

    const serialised = JSON.stringify(lastLine());
    expect(serialised).not.toContain('Bearer abc');
    expect(serialised).not.toContain('hunter2');
    expect(serialised).toContain('[redacted]');
  });
});
