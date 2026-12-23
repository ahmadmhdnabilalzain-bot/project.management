import { describe, expect, it } from 'vitest';
import { runWithRequestContext, runWithTenantContext } from '../context/request-context.js';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';
import { sanitizeSerializedError } from '../redaction/index.js';

describe('logger options', () => {
  it('emits the standard fields: ISO UTC timestamp, level label, service, installation and message', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info('hello');

    const line = lastLine();
    expect(line).toMatchObject({
      level: 'info',
      service: 'api',
      version: '1.2.3',
      client: 'acme-build',
      commit: 'abcdef1',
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

  it('never adds the client address to an ordinary line, even inside a request context', () => {
    const { logger, lastLine } = createCapturingLogger();

    runWithRequestContext({ requestId: 'req-42', clientIp: '198.51.100.7' }, () => {
      logger.info('inside');
    });

    expect(lastLine()).toMatchObject({ requestId: 'req-42' });
    expect(lastLine()).not.toHaveProperty('clientIp');
    expect(JSON.stringify(lastLine())).not.toContain('198.51.100.7');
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

  it('drops the query of a redirect target: a sign-in redirect carries state and nonce', () => {
    const { logger, lastLine } = createCapturingLogger();
    const location = 'https://idp.example.test/auth?state=one-time-state&nonce=one-time-nonce#frag';

    logger.info(
      { res: { statusCode: 302, headersSent: true, getHeaders: () => ({ location }) } },
      'x',
    );

    expect(lastLine()).toMatchObject({
      res: { headers: { location: 'https://idp.example.test/auth' } },
    });
    expect(JSON.stringify(lastLine())).not.toContain('one-time');
  });
});

describe('credential fields at any depth', () => {
  const VALUE = 'not-a-real-value-0815';

  it.each([
    'password',
    'token',
    'accessToken',
    'refreshToken',
    'authorization',
    'cookie',
    'clientSecret',
    'secretAccessKey',
    'sessionToken',
    'idToken',
    'id_token',
    'apiKey',
    'x-vault-token',
    'set-cookie',
  ])('blanks %s at the top, nested, in headers and in interpolation', (key) => {
    const { logger, lastLine } = createCapturingLogger();

    for (const fields of [
      { [key]: VALUE },
      { a: { b: { [key]: VALUE } } },
      { headers: { [key]: VALUE } },
    ]) {
      logger.info(fields, 'x');
      expect(JSON.stringify(lastLine())).not.toContain(VALUE);
    }
    logger.info('v %j', { [key]: VALUE });
    expect(JSON.stringify(lastLine())).not.toContain(VALUE);
  });

  it('keeps fields that only look alike', () => {
    const { logger, lastLine } = createCapturingLogger();
    const fields = {
      tokenCount: 3,
      tokenExpiresAt: 'soon',
      cookieName: 'pm',
      authorizationDecision: 'allow',
      passwordPolicy: 'long',
      sessionTokenCount: 1,
    };

    logger.info(fields, 'x');

    expect(lastLine()).toMatchObject(fields);
  });

  it('scrubs a cause that is a string, in a serialized error', () => {
    const cause = `connect redis://user:${VALUE}@valkey:6379 failed`;

    const serialized = sanitizeSerializedError({
      message: 'queue down',
      cause,
      aggregateErrors: [cause],
    });

    expect(JSON.stringify(serialized)).not.toContain(VALUE);
    expect(JSON.stringify(serialized)).toContain('valkey:6379');
  });
});
