import { describe, expect, it } from 'vitest';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';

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

  it.each([
    'X-Amz-Signature',
    'x-amz-security-token',
    'X_AMZ_SIGNATURE',
    'xAmzSignature',
    'X%2DAmz%2DSignature',
    'X%252DAmz%252DSignature',
  ])(
    'blanks the value of the AWS signing key %s, for example a parsed query or header map',
    (key) => {
      const { logger, lastLine } = createCapturingLogger();

      logger.info({ query: { [key]: 'SIG-123', keep: 'visible' } }, 'x');

      const line = JSON.stringify(lastLine());
      expect(line).not.toContain('SIG-123');
      expect(line).toContain('visible');
    },
  );

  it('scrubs a presigned URL that is used as a key', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ downloads: { 'https://b.example/d?X-Amz-Signature=SIG-123': 'ready' } }, 'x');

    const line = JSON.stringify(lastLine());
    expect(line).not.toContain('SIG-123');
    expect(line).toContain('b.example/d');
    expect(line).toContain('ready');
  });
});
