import { describe, expect, it } from 'vitest';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';
import { SENSITIVE_FIELDS, isSensitiveKey, scrubLogObject } from './sensitive-data.js';

/** Pinned copy of the S2 list. Pending leader ruling; it will point at the ADR once amended. */
const EXPECTED_S2_KEYS = [
  'amount',
  'amounts',
  'rate',
  'rates',
  'unitRate',
  'unitPrice',
  'price',
  'boqPrice',
  'lineAmount',
  'contractRate',
  'contractValue',
  'contractSum',
  'contractAmount',
  'subcontractRate',
  'subcontractValue',
  'subcontractSum',
  'ipcAmount',
  'certifiedAmount',
  'paymentAmount',
  'variationValue',
  'voValue',
  'backchargeAmount',
  'supplierQuote',
  'quoteAmount',
  'bondNumber',
  'escrowAccount',
  'escrowAccountNumber',
];

describe('S2 commercial field redaction (ADR-0018 O6)', () => {
  it('lists exactly the pinned S2 keys', () => {
    expect([...SENSITIVE_FIELDS.S2].sort()).toEqual([...EXPECTED_S2_KEYS].sort());
  });

  it.each(SENSITIVE_FIELDS.S2)('classifies %s as sensitive, in any spelling', (key) => {
    expect(isSensitiveKey(key)).toBe(true);
    expect(isSensitiveKey(key.toUpperCase())).toBe(true);
    expect(isSensitiveKey(key.replaceAll(/([a-z])([A-Z])/g, '$1_$2'))).toBe(true);
  });

  it('does not blank near-miss names', () => {
    for (const key of ['rateLimit', 'itemCount', 'amountOfFiles', 'priceless']) {
      expect(isSensitiveKey(key)).toBe(false);
    }
  });

  it('blanks S2 values at any depth in a log object', () => {
    const out = scrubLogObject({
      ipc: { lines: [{ certifiedAmount: 'VALUE-9' }] },
      unit_price: 'VALUE-9',
    });
    expect(JSON.stringify(out)).not.toContain('VALUE-9');
  });

  it('blanks S2 values written through the logger, including child bindings', () => {
    const { logger, lastLine } = createCapturingLogger();
    logger.child({ contractValue: 'VALUE-9' }).info({ voValue: 'VALUE-9' }, 'x');
    expect(JSON.stringify(lastLine())).not.toContain('VALUE-9');
    expect(lastLine()['message']).toBe('x');
  });
});
