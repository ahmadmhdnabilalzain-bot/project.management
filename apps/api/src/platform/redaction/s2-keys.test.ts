import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';
import { SENSITIVE_FIELDS, isSensitiveKey, scrubLogObject } from './sensitive-data.js';

const ADR_PATH = resolve(
  import.meta.dirname,
  '../../../../../docs/decisions/0018-observability.md',
);

/** Keys in the first column of the S2 table in ADR-0018 "Amendment 1: the S2 key list". */
function adrS2Keys(): string[] {
  const text = readFileSync(ADR_PATH, 'utf8');
  const section = text.indexOf('### Amendment 1: the S2 key list');
  const start = section === -1 ? -1 : text.indexOf('| Keys | Source |', section);
  if (start === -1) {
    throw new Error('ADR-0018 Amendment 1 S2 key list table not found');
  }
  const keys: string[] = [];
  for (const line of text.slice(start).split('\n').slice(2)) {
    if (!line.startsWith('|')) {
      break;
    }
    keys.push(...[...(line.split('|')[1] ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? ''));
  }
  return keys;
}

describe('S2 commercial field redaction (ADR-0018 O6)', () => {
  it('lists the same keys as the ADR-0018 Amendment 1 S2 table', () => {
    expect([...SENSITIVE_FIELDS.S2].sort()).toEqual(adrS2Keys().sort());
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
