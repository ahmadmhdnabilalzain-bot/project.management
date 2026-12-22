import { stdSerializers } from 'pino';
import { describe, expect, it } from 'vitest';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';
import { createProcessLogger } from '../../processes/process-runtime.js';
import { sanitizeSerializedError, scrubString } from './sensitive-data.js';
import { scrubAttributes } from './telemetry-attributes.js';

const SECRET = 'S3cr3t-value';

describe('credentials inside a URL', () => {
  it.each([
    [
      `postgres://pm_app:${SECRET}@db.internal:5432/pm`,
      'postgres://[redacted]@db.internal:5432/pm',
    ],
    [
      `postgresql://pm_app:${SECRET}@db/pm?sslmode=require`,
      'postgresql://[redacted]@db/pm?sslmode=require',
    ],
    [`redis://:${SECRET}@valkey:6379/0`, 'redis://[redacted]@valkey:6379/0'],
    [`rediss://default:${SECRET}@valkey:6380`, 'rediss://[redacted]@valkey:6380'],
    [`amqp://guest:${SECRET}@mq:5672/%2f`, 'amqp://[redacted]@mq:5672/%2f'],
    [`http://admin:${SECRET}@gotenberg:3000/health`, 'http://[redacted]@gotenberg:3000/health'],
    [`https://${SECRET}@api.example.test/v1`, 'https://[redacted]@api.example.test/v1'],
    [`s3://AKIAEXAMPLE:${SECRET}@bucket/key`, 's3://[redacted]@bucket/key'],
    // A user without a password, an encoded password, and a raw `@` inside one.
    ['redis://default@valkey:6379', 'redis://[redacted]@valkey:6379'],
    [`redis://u:p%40ss%3A${SECRET}@valkey`, 'redis://[redacted]@valkey'],
    [`redis://u:p@${SECRET}@valkey`, 'redis://[redacted]@valkey'],
    // Characters the URL parser accepts unencoded in a password.
    ...['"', "'", '<', '>', '`', '\\'].map((mark): [string, string] => [
      `redis://u:p${mark}${SECRET}@valkey`,
      'redis://[redacted]@valkey',
    ]),
  ])('are removed from %s', (text, expected) => {
    expect(scrubString(`connect ${text} failed`)).toBe(`connect ${expected} failed`);
  });

  it('are removed from every URL in one string', () => {
    const scrubbed = scrubString(
      `primary=redis://:${SECRET}@a:6379,replica=redis://:${SECRET}@b:6379 "postgres://u:${SECRET}@c/d"`,
    );

    expect(scrubbed).not.toContain(SECRET);
    expect(scrubbed.match(/\[redacted\]@/g)).toHaveLength(3);
  });

  it.each([
    'https://api.example.test/v1/users/a@b',
    'https://api.example.test?to=someone@example.test',
    'https://api.example.test#@anchor',
    'mail someone@example.test about redis://valkey:6379',
  ])('leaves %s alone', (text) => {
    expect(scrubString(text)).toBe(text);
  });

  it('are removed from an error, its stack, its causes and its aggregated errors', () => {
    const url = `redis://:${SECRET}@valkey:6379`;
    const error = new Error(`outer ${url}`, {
      cause: new AggregateError([new Error(`each ${url}`)], `inner ${url}`),
    });

    const serialized = JSON.stringify(sanitizeSerializedError(stdSerializers.errWithCause(error)));

    expect(serialized).toContain('each redis://[redacted]@valkey:6379');
    expect(serialized).not.toContain(SECRET);
  });

  it('are removed from the API logger: message, field and error', () => {
    const { logger, lastLine } = createCapturingLogger();
    const url = `postgres://pm_app:${SECRET}@db/pm`;

    logger.warn({ target: url, err: new Error(url) }, `could not reach ${url}`);

    const line = JSON.stringify(lastLine());
    expect(line).toContain('postgres://[redacted]@db/pm');
    expect(line).not.toContain(SECRET);
  });

  it.each([
    ['the error alone', (error: Error) => [error]],
    ['the error under err', (error: Error) => [{ err: error }]],
  ])('are removed when pino takes the message from %s', (_name, args) => {
    const { logger, lastLine } = createCapturingLogger();
    const [first] = args(new Error(`refused redis://:${SECRET}@valkey`));

    logger.error(first);

    expect(JSON.stringify(lastLine())).not.toContain(SECRET);
  });

  // Every shape pino 'copies err.message' for, not only a lone argument.
  const failure = () => new Error(`refused redis://:${SECRET}@valkey`);
  it.each([
    ['an explicit undefined message', () => [{ err: failure() }, undefined]],
    ['an error and an explicit undefined', () => [failure(), undefined]],
    ['an msg key, which is not the message key', () => [{ err: failure(), msg: 'x' }]],
    ['a Nest-style context object', () => [{ context: 'Relay', err: failure() }]],
    ['an error-like object', () => [{ err: { message: failure().message } }]],
  ])('are removed with %s', (_name, args) => {
    const { logger, lastLine } = createCapturingLogger();
    const error: (...values: unknown[]) => void = logger.error.bind(logger);

    error(...args());

    expect(lastLine()['message']).toBe('refused redis://[redacted]@valkey');
    expect(JSON.stringify(lastLine())).not.toContain(SECRET);
  });

  it('a database value copied into the message is removed with it', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.error(Object.assign(new Error(`invalid input syntax: "${SECRET}"`), { code: '22P02' }));

    expect(lastLine()['message']).toBe('Database error 22P02');
    expect(JSON.stringify(lastLine())).not.toContain(SECRET);
  });

  it('are removed from span attributes', () => {
    const attributes = scrubAttributes({ 'error.type': `redis://:${SECRET}@valkey/0` });
    expect(attributes).toEqual({ 'error.type': 'redis://[redacted]@valkey/0' });

    expect(JSON.stringify(attributes)).not.toContain(SECRET);
  });

  it.each([
    [`redis://u:pa ${SECRET}@valkey:6379 refused`, 'redis://[redacted]@valkey:6379 refused'],
    [`postgres://pm_app:${SECRET} two words@db/pm`, 'postgres://[redacted]@db/pm'],
  ])('are removed when the password holds a raw space: %s', (text, expected) => {
    expect(scrubString(text)).toBe(expected);
  });

  it.each([
    '{"url":"redis://valkey:6379","owner":"a@x.test"}',
    '{"url":"redis://valkey","owner":"a@x.test"}',
    "['redis://valkey:6379', 'a@x.test']",
    'redis://valkey:6379 refused the login of a@x.test',
  ])('do not take the text that follows a URL without any: %s', (text) => {
    expect(scrubString(text)).toBe(text);
  });

  it('stays linear on hostile long input', () => {
    const hostile = [
      'a'.repeat(200_000),
      `redis://${'a'.repeat(200_000)}`,
      `redis://${'@'.repeat(200_000)} x`,
      '://'.repeat(70_000),
      '://a'.repeat(50_000),
      `${'a.'.repeat(100_000)}://`,
      `redis://u:p${' '.repeat(200_000)}`,
      '://u: '.repeat(40_000),
    ];
    const started = performance.now();

    for (const text of hostile) {
      scrubString(text);
    }

    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('a password that looks like the end of a quoted value', () => {
  it.each([
    ['a double quote and a comma', `pa",${SECRET}`],
    ['a double quote and a brace', `pa"}${SECRET}`],
    ['a single quote and a comma', `pa',${SECRET}`],
    ['a single quote and a bracket', `pa']${SECRET}`],
    ['a backtick and a comma', `pa\`,${SECRET}`],
    ['an escaped quote and a comma', `pa\\",${SECRET}`],
    ['digits, a quote and a comma', `123",${SECRET}`],
    ['a space and a double quote', `pa ss"${SECRET}`],
    ['a space and a single quote', `pa ss'${SECRET}`],
  ])('is removed: %s', (_name, password) => {
    expect(scrubString(`connect redis://u:${password}@valkey:6379 failed`)).toBe(
      'connect redis://[redacted]@valkey:6379 failed',
    );
  });

  it.each([
    '{"url":"redis://valkey","owner":"a@x.test"}',
    '{\\"url\\":\\"redis://valkey\\",\\"owner\\":\\"a@x.test\\"}',
    "{ url: 'redis://valkey:6379', owner: 'a@x.test' }",
    '[`redis://valkey`, `a@x.test`]',
    '["redis://[::1]:6379","a@x.test"]',
  ])('leaves the quoted URL without credentials and the text after it: %s', (text) => {
    expect(scrubString(text)).toBe(text);
  });
});

describe('the request and response of a log line', () => {
  const url = `redis://:${SECRET}@valkey`;

  it('are scrubbed when they are plain objects', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.warn({ req: { id: url, method: 'GET', url: `/proxy/${url}` } }, 'request');
    expect(JSON.stringify(lastLine())).not.toContain(SECRET);

    logger.warn({ res: { statusCode: 302, headers: { 'x-upstream': url } } }, 'response');
    expect(JSON.stringify(lastLine())).not.toContain(SECRET);
    expect(lastLine()['res']).toMatchObject({ statusCode: 302 });
  });

  it('are scrubbed on a child logger', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.child({ req: { url: `/proxy/${url}` } }).warn('request');

    expect(JSON.stringify(lastLine())).not.toContain(SECRET);
  });

  it('are scrubbed by the logger of the relay and the worker', () => {
    const lines: string[] = [];
    const logger = createProcessLogger(
      { logLevel: 'info', client: 'acme-build', version: '1', commit: 'abcdef1' },
      'relay',
      {
        write: (line) => {
          lines.push(line);
        },
      },
    );

    logger.warn({ req: { url, password: SECRET }, res: { target: url, iban: SECRET } }, 'x');
    logger.child({ req: { url } }).warn('y');

    expect(lines.join('')).not.toContain(SECRET);
    expect(lines).toHaveLength(2);
  });
});
