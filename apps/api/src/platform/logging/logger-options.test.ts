import { describe, expect, it } from 'vitest';
import { runWithRequestContext, runWithTenantContext } from '../context/request-context.js';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';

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
