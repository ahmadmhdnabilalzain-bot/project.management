import { describe, expect, it } from 'vitest';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';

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

  it('scrubs object arguments used for interpolation, not only the merging object', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info('value %j', { 'X-Amz-Signature': 'SIG-123', nested: { wage: 'VALUE-123' } });

    const line = JSON.stringify(lastLine());
    expect(line).not.toContain('SIG-123');
    expect(line).not.toContain('VALUE-123');
  });

  it('still serializes an Error passed as the first argument', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.error(new Error('boom'));

    expect(lastLine()['err']).toMatchObject({ message: 'boom' });
  });
});
