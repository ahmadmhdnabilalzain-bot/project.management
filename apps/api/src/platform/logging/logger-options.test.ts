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

  it('adds the resolved client address to every line logged inside a request context', () => {
    const { logger, lastLine } = createCapturingLogger();

    runWithRequestContext({ requestId: 'req-42', clientIp: '198.51.100.7' }, () => {
      logger.info('inside');
    });

    expect(lastLine()).toMatchObject({ requestId: 'req-42', clientIp: '198.51.100.7' });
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

describe('S3 and S4 field redaction (threat model T-29)', () => {
  it.each([
    ['S3', 'emiratesId'],
    ['S3', 'passportNumber'],
    ['S3', 'visa'],
    ['S3', 'labourCard'],
    ['S3', 'dob'],
    ['S3', 'phone'],
    ['S3', 'injuryDetails'],
    ['S4', 'wage'],
    ['S4', 'salary'],
    ['S4', 'iban'],
    ['S4', 'bankAccountNumber'],
    ['S4', 'deductions'],
  ])('blanks the %s field %s wherever it is logged', (_dataClass, field) => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ [field]: 'VALUE-123', nested: { worker: { [field]: 'VALUE-123' } } }, 'x');

    expect(JSON.stringify(lastLine())).not.toContain('VALUE-123');
    expect(lastLine()['message']).toBe('x');
  });

  it.each(['Emirates_ID', 'EMIRATESID', 'passport-number', 'Bank_Account'])(
    'matches %s regardless of case and separators',
    (field) => {
      const { logger, lastLine } = createCapturingLogger();

      logger.info({ [field]: 'VALUE-123' }, 'x');

      expect(JSON.stringify(lastLine())).not.toContain('VALUE-123');
    },
  );

  it.each(['passport_enc', 'wageEnc', 'ibanEncrypted', 'emirates_id_enc'])(
    'blanks the encrypted column %s',
    (field) => {
      const { logger, lastLine } = createCapturingLogger();

      logger.info({ row: { [field]: 'CIPHERTEXT-123' } }, 'x');

      expect(JSON.stringify(lastLine())).not.toContain('CIPHERTEXT-123');
    },
  );

  it('reaches sensitive fields inside arrays', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ workers: [{ name: 'visible', wage: 'VALUE-123' }] }, 'x');

    const line = JSON.stringify(lastLine());
    expect(line).not.toContain('VALUE-123');
    expect(line).toContain('visible');
  });

  it('keeps ordinary fields', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ projectId: 'p-1', status: 'open', count: 3 }, 'x');

    expect(lastLine()).toMatchObject({ projectId: 'p-1', status: 'open', count: 3 });
  });

  it('survives circular references and very deep objects', () => {
    const { logger, lastLine } = createCapturingLogger();
    const circular: Record<string, unknown> = { wage: 'VALUE-123' };
    circular['self'] = circular;
    let deep: Record<string, unknown> = { wage: 'VALUE-123' };
    for (let level = 0; level < 20; level += 1) {
      deep = { next: deep };
    }

    logger.info({ circular, deep }, 'x');

    expect(JSON.stringify(lastLine())).not.toContain('VALUE-123');
  });
});

describe('presigned URL redaction (threat model T-18, T-29)', () => {
  const presigned =
    'https://bucket.s3.me-central-1.amazonaws.com/doc.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAEXAMPLE%2F20261207&X-Amz-Signature=SIG-123&X-Amz-Expires=300';

  it('strips every X-Amz-* parameter value from a logged string', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ downloadUrl: presigned }, 'issued');

    const line = JSON.stringify(lastLine());
    expect(line).not.toContain('SIG-123');
    expect(line).not.toContain('AKIAEXAMPLE');
    expect(line).toContain('X-Amz-Signature=[redacted]');
    expect(line).toContain('bucket.s3.me-central-1.amazonaws.com/doc.pdf');
  });

  it('strips them from nested values and arrays, and case-insensitively', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ files: [{ url: presigned.replaceAll('X-Amz', 'x-amz') }] }, 'x');

    expect(JSON.stringify(lastLine())).not.toContain('SIG-123');
  });

  it.each([
    ['percent-encoded name', 'https://b.example/d?X%2DAmz%2DSignature=SIG-123&X-Amz-Expires=300'],
    ['lowercase percent-encoding', 'https://b.example/d?x%2damz%2dsignature%3dSIG-123&a=1'],
    [
      'a presigned URL nested in another URL',
      'https://app.example/go?next=https%3A%2F%2Fb.example%2Fd%3FX-Amz-Signature%3DSIG-123%26X-Amz-Expires%3D300',
    ],
    ['double-encoded', 'https://b.example/d?X%252DAmz%252DSignature%253DSIG-123'],
    ['a bare query string', 'X-Amz-Signature=SIG-123&X-Amz-Expires=300'],
    ['semicolon-separated parameters', 'https://b.example/d;X-Amz-Signature=SIG-123;a=1'],
    ['an encoded dash inside the name', 'https://b.example/d?X-Amz-Security%2DToken=SIG-123'],
    [
      'several encoded dashes in the name',
      'https://b.example/d?X%2DAmz%2DSigned%2DHeaders=SIG-123',
    ],
    [
      'a double-encoded separator',
      'https://app.example/go?next=https%253A%252F%252Fb%252Fd%253FX-Amz-Signature%253DSIG-123',
    ],
    ['a parameter at the start of a later line', 'first line\nX-Amz-Signature=SIG-123'],
  ])('strips the signature when it is %s', (_form, url) => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ url }, 'x');

    expect(JSON.stringify(lastLine())).not.toContain('SIG-123');
  });

  it('keeps what follows an encoded parameter and the host and path', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ url: 'https://b.example/doc.pdf?x%2Damz%2Dsignature%3DSIG-123&keep=1' }, 'x');

    const line = JSON.stringify(lastLine());
    expect(line).toContain('b.example/doc.pdf');
    expect(line).toContain('keep=1');
  });

  it('strips them from an error message and stack', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.error({ err: new Error(`upload failed for ${presigned}`) }, 'x');

    expect(JSON.stringify(lastLine())).not.toContain('SIG-123');
  });
});

describe('database error redaction (threat model T-29)', () => {
  /** Shaped like a Drizzle error wrapping a pg unique violation. */
  function databaseError(): Error {
    const pgError = Object.assign(new Error('duplicate key value violates unique constraint "k"'), {
      code: '23505',
      severity: 'ERROR',
      constraint: 'k',
      detail: 'Key (passport)=(DETAIL-VALUE) already exists.',
      where: 'PL/pgSQL function f() line 3 at SQL statement WHERE-VALUE',
      hint: 'HINT-VALUE',
      internalQuery: 'select INTERNAL-VALUE',
      parameters: ['PARAM-VALUE'],
    });
    return Object.assign(
      new Error('Failed query: insert into workers (passport) values ($1)\nparams: PARAM-VALUE', {
        cause: pgError,
      }),
      { query: 'insert into workers (passport) values ($1)', params: ['PARAM-VALUE'] },
    );
  }

  const forbidden = ['DETAIL-VALUE', 'WHERE-VALUE', 'HINT-VALUE', 'INTERNAL-VALUE', 'PARAM-VALUE'];

  it.each(forbidden)('never logs %s', (value) => {
    const { logger, lastLine } = createCapturingLogger();

    logger.error({ err: databaseError() }, 'query failed');

    expect(JSON.stringify(lastLine())).not.toContain(value);
  });

  it('keeps what is needed to debug: error code, constraint, and the parameterised query text', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.error({ err: databaseError() }, 'query failed');

    const line = JSON.stringify(lastLine());
    expect(line).toContain('23505');
    expect(line).toContain('"constraint":"k"');
    expect(line).toContain('insert into workers (passport) values ($1)');
  });

  it('drops the echo fields from the cause chain at every depth', () => {
    const { logger, lastLine } = createCapturingLogger();
    const inner = Object.assign(new Error('inner'), { detail: 'DETAIL-VALUE' });
    const outer = new Error('outer', { cause: new Error('middle', { cause: inner }) });

    logger.error({ err: outer }, 'x');

    expect(JSON.stringify(lastLine())).not.toContain('DETAIL-VALUE');
  });
});

describe('redaction cannot be bypassed through other logging paths', () => {
  const presigned = 'https://b.example/doc.pdf?X-Amz-Signature=SIG-123&X-Amz-Expires=300';

  it('blanks a string-valued sensitive property on an error', () => {
    const { logger, lastLine } = createCapturingLogger();
    const error = Object.assign(new Error('failed'), { passport: 'VALUE-123', wage: 'VALUE-123' });

    logger.error({ err: error }, 'x');

    expect(JSON.stringify(lastLine())).not.toContain('VALUE-123');
  });

  it('scrubs objects nested inside an error property', () => {
    const { logger, lastLine } = createCapturingLogger();
    const error = Object.assign(new Error('failed'), {
      meta: { worker: { iban: 'VALUE-123' }, url: presigned },
    });

    logger.error({ err: error }, 'x');

    const line = JSON.stringify(lastLine());
    expect(line).not.toContain('VALUE-123');
    expect(line).not.toContain('SIG-123');
  });

  it('sanitizes an Error logged under a key other than err', () => {
    const { logger, lastLine } = createCapturingLogger();
    const failure = Object.assign(new Error('Failed query: select\nparams: PARAM-VALUE'), {
      params: ['PARAM-VALUE'],
      detail: 'DETAIL-VALUE',
    });

    logger.error({ failure }, 'x');

    const line = JSON.stringify(lastLine());
    expect(line).not.toContain('PARAM-VALUE');
    expect(line).not.toContain('DETAIL-VALUE');
  });

  it('blanks sensitive fields bound on a child logger', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.child({ wage: 'VALUE-123', requestId: 'req-1' }).info('x');

    expect(JSON.stringify(lastLine())).not.toContain('VALUE-123');
    expect(lastLine()).toMatchObject({ requestId: 'req-1' });
  });

  it('strips presigned-URL parameters from the message and its interpolation arguments', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info(`uploaded ${presigned}`);
    expect(JSON.stringify(lastLine())).not.toContain('SIG-123');

    logger.info('uploaded %s', presigned);
    expect(JSON.stringify(lastLine())).not.toContain('SIG-123');
    expect(lastLine()['message']).toContain('X-Amz-Signature=[redacted]');
  });

  it('terminates on an error that references itself or loops through another error', () => {
    const { logger, lastLine } = createCapturingLogger();
    const selfReferencing: Error & { wage: string; self?: unknown } = Object.assign(
      new Error('loop'),
      { wage: 'VALUE-123' },
    );
    selfReferencing.self = selfReferencing;
    const first: Error & { other?: unknown } = new Error('first');
    const second: Error & { other?: unknown } = new Error('second');
    first.other = second;
    second.other = first;
    // An error whose own (plain-object) property points back at the error: serializers copy
    // the property, so the walk meets the same error again through it.
    const viaHolder: Error & { holder?: { err: Error } } = new Error('holder');
    viaHolder.holder = { err: viaHolder };

    expect(() => {
      logger.error({ err: selfReferencing, failure: first, viaHolder }, 'x');
    }).not.toThrow();
    expect(JSON.stringify(lastLine())).not.toContain('VALUE-123');
  });

  it('bounds a very long cause chain', () => {
    const { logger, lastLine } = createCapturingLogger();
    let chain = new Error('root');
    for (let level = 0; level < 200; level += 1) {
      chain = new Error(`level ${String(level)}`, { cause: chain });
    }

    expect(() => {
      logger.error({ err: chain }, 'x');
    }).not.toThrow();
    expect(lastLine()['message']).toBe('x');
  });

  it('sanitizes each error inside an AggregateError', () => {
    const { logger, lastLine } = createCapturingLogger();
    const first = Object.assign(new Error('Failed query: a\nparams: PARAM-VALUE'), {
      detail: 'DETAIL-VALUE',
      params: ['PARAM-VALUE'],
    });
    const second = Object.assign(new Error('other'), { wage: 'VALUE-123', hint: 'HINT-VALUE' });

    logger.error({ err: new AggregateError([first, second], 'many') }, 'x');

    const line = JSON.stringify(lastLine());
    for (const leaked of ['PARAM-VALUE', 'DETAIL-VALUE', 'VALUE-123', 'HINT-VALUE']) {
      expect(line).not.toContain(leaked);
    }
  });
});
