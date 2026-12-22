import { describe, expect, it } from 'vitest';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';
import { SENSITIVE_FIELDS, isSensitiveKey, scrubLogObject } from './sensitive-data.js';
import { scrubAttributes } from './telemetry-attributes.js';

/** Key material and decrypted values never leave the process in a log line or a span (P-KEY, T-35). */
const CANARY = 'KEY-MATERIAL-CANARY-0451';

describe('key material in logs', () => {
  it.each(SENSITIVE_FIELDS.KEY)('classifies %s as sensitive in any spelling', (key) => {
    expect(isSensitiveKey(key)).toBe(true);
    expect(isSensitiveKey(key.toUpperCase())).toBe(true);
    expect(isSensitiveKey(key.replaceAll(/([a-z])([A-Z])/g, '$1_$2'))).toBe(true);
  });

  it('leaves key ids and other identifiers alone, so a key id can be logged', () => {
    for (const key of [
      'keyId',
      'wrappingKeyId',
      'dataKeyId',
      'subjectId',
      'operation',
      'table',
      'column',
      'rowId',
    ]) {
      expect(isSensitiveKey(key), key).toBe(false);
    }
  });

  it('blanks key fields at any depth of a log object', () => {
    const out = scrubLogObject({
      keyId: 'dev:0123456789abcdef',
      crypto: { wrapped_key: CANARY, nested: [{ plaintext: CANARY }, { devRootKey: CANARY }] },
      data_key: CANARY,
    });

    expect(JSON.stringify(out)).not.toContain(CANARY);
    expect(JSON.stringify(out)).toContain('dev:0123456789abcdef');
  });

  // Named here rather than read from the list, so that dropping a name from the list fails.
  it.each([
    'keyMaterial',
    'developmentRootKey',
    'developmentRetiredRootKeys',
    'cryptoDevRootKey',
    'cryptoDevRetiredRootKeys',
  ])('blanks %s', (key) => {
    const out = scrubLogObject({ crypto: { [key]: CANARY } });

    expect(JSON.stringify(out)).not.toContain(CANARY);
  });

  it('keeps key material out of a real pino line, including a logged error', () => {
    const { logger, lastLine } = createCapturingLogger();

    logger.info({ keyId: 'dev:0123456789abcdef', dataKey: CANARY, plaintext: CANARY }, 'sealing');
    expect(JSON.stringify(lastLine())).not.toContain(CANARY);
    expect(JSON.stringify(lastLine())).toContain('dev:0123456789abcdef');

    logger.error({ err: Object.assign(new Error('boom'), { privateKey: CANARY }) }, 'failed');
    expect(JSON.stringify(lastLine())).not.toContain(CANARY);
  });
});

describe('key material in spans', () => {
  it('drops every key-related attribute: none is on the span allow-list', () => {
    const out = scrubAttributes({
      'pm.crypto.plaintext': CANARY,
      'pm.crypto.data_key': CANARY,
      'pm.crypto.key_id': 'dev:0123456789abcdef',
      plaintext: CANARY,
      dataKey: CANARY,
      keyId: 'dev:0123456789abcdef',
      'http.route': '/v1/people/:personId/documents',
    });

    expect(out).toEqual({ 'http.route': '/v1/people/:personId/documents' });
  });
});
