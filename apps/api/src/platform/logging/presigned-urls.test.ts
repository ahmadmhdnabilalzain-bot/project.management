import { describe, expect, it } from 'vitest';
import { scrubString } from './sensitive-data.js';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';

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

  it.each([
    ['a space', 'see X-Amz-Signature=SIG-123 here'],
    ['a comma', 'a=1,X-Amz-Signature=SIG-123'],
    ['a double quote', '"X-Amz-Signature=SIG-123"'],
    ['a single quote', "'X-Amz-Signature=SIG-123'"],
    ['a slash', 'https://b.example/d/X-Amz-Signature=SIG-123'],
    ['a hash', 'https://b.example/d#X-Amz-Signature=SIG-123'],
    ['a colon', 'host:X-Amz-Signature=SIG-123'],
    ['a tab', 'a=1\tX-Amz-Signature=SIG-123'],
  ])('strips a parameter preceded by %s', (_separator, text) => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ text }, 'x');

    expect(JSON.stringify(lastLine())).not.toContain('SIG-123');
  });

  it.each([
    ['X-Amz-Signature: SIG-123'],
    ['x-amz-security-token:SIG-123'],
    ['X-Amz-Signature:\t  SIG-123'],
    ['host: b.example\nX-Amz-Signature: SIG-123'],
  ])('strips the header form %j', (header) => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ header }, 'x');

    expect(JSON.stringify(lastLine())).not.toContain('SIG-123');
  });

  it('strips a parameter after a double-encoded ampersand', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ url: 'https://b.example/d?a=1%2526X-Amz-Signature=SIG-123' }, 'x');

    const line = JSON.stringify(lastLine());
    expect(line).not.toContain('SIG-123');
    expect(line).toContain('a=1');
  });

  it.each([
    ['a # fragment', '#section-keep'],
    ['an encoded %23 fragment', '%23section-keep'],
  ])('stops at %s and keeps it', (_kind, fragment) => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ url: `https://b.example/d?X-Amz-Signature=SIG-123${fragment}` }, 'x');

    const line = JSON.stringify(lastLine());
    expect(line).not.toContain('SIG-123');
    expect(line).toContain('section-keep');
  });
});

describe('presigned URL scrubbing stays linear (no ReDoS)', () => {
  const SIZE = 200_000;
  const pathological: [string, string][] = [
    ['a long name with no equals sign', `?X-Amz-${'a'.repeat(SIZE)}`],
    ['a repeated marker with no equals sign', 'X-Amz-a'.repeat(SIZE / 7)],
    ['a repeated separator and marker', ' X-Amz-'.repeat(SIZE / 7)],
    ['a long chain of encoded dashes', `X%2DAmz%2D${'%2D'.repeat(SIZE / 3)}`],
    ['a long chain of double-encoded dashes', `X%2DAmz%2D${'%252D'.repeat(SIZE / 5)}`],
    ['many lines starting with a marker', 'X-Amz-a\n'.repeat(SIZE / 8)],
    ['a very long value', `X-Amz-Signature=${'a'.repeat(SIZE)}`],
    [
      'a long run of colons and spaces',
      `X-Amz-Signature${':'.repeat(SIZE / 2)}${' '.repeat(SIZE / 2)}`,
    ],
  ];

  it.each(pathological)('finishes quickly on %s (200 KB)', (_shape, input) => {
    const started = performance.now();

    scrubString(input);

    // A backtracking-prone pattern needs seconds to minutes here; this bound is generous for slow CI.
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it.each([
    ['JSON', '{"X-Amz-Signature":"SIG-123","a":"b"}'],
    ['JSON with spaces', '{"X-Amz-Signature" : "SIG-123", "a": "b"}'],
    ['single-quoted', "{'X-Amz-Signature': 'SIG-123'}"],
    ['escaped JSON inside another string', '{"body":"{\\"X-Amz-Signature\\":\\"SIG-123\\"}"}'],
  ])('strips a quoted signature in %s', (_form, text) => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ text }, 'x');

    expect(JSON.stringify(lastLine())).not.toContain('SIG-123');
  });
});
