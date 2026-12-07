import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSensitiveKey } from './sensitive-data.js';
import {
  DECLARED_ATTRIBUTES,
  MAX_ATTRIBUTE_VALUE_LENGTH,
  isAllowedAttribute,
  scrubAttributes,
} from './telemetry-attributes.js';

const ADR_PATH = resolve(
  import.meta.dirname,
  '../../../../../docs/decisions/0018-observability.md',
);

/** Keys in the first column of the span allow-list table (ADR-0018 O5/O6). */
function adrDeclaredKeys(): string[] {
  const text = readFileSync(ADR_PATH, 'utf8');
  const start = text.indexOf('| Key | Data class |');
  if (start === -1) {
    throw new Error('ADR-0018 declared-attribute table not found');
  }
  const keys: string[] = [];
  for (const line of text.slice(start).split('\n').slice(2)) {
    if (!line.startsWith('|')) {
      break;
    }
    const firstCell = line.split('|')[1] ?? '';
    const dataClass = (line.split('|')[2] ?? '').trim();
    expect(dataClass, `data class of row ${firstCell}`).toBe('S0');
    keys.push(...[...firstCell.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? ''));
  }
  return keys;
}

// Small deterministic PRNG so failures reproduce (no new dependency).
function prng(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function randomText(next: () => number): string {
  const alphabet = 'abcXYZ019 .-_/:?=&%#@"\'\\{}[]';
  const length = Math.floor(next() * 40);
  return Array.from({ length }, () => alphabet[Math.floor(next() * alphabet.length)]).join('');
}

function randomValue(next: () => number): unknown {
  const pick = Math.floor(next() * 9);
  const cyclic: Record<string, unknown> = {};
  cyclic['self'] = cyclic;
  const values: unknown[] = [
    randomText(next),
    next() * 1e6,
    next() > 0.5,
    null,
    undefined,
    [randomText(next), 1, {}],
    { nested: randomText(next) },
    cyclic,
    Symbol('s'),
  ];
  return values[pick];
}

describe('telemetry attribute allow-list', () => {
  it('equals the declared-attribute table in ADR-0018', () => {
    const code = DECLARED_ATTRIBUTES.map((a) => a.key).sort();
    expect(code).toEqual(adrDeclaredKeys().sort());
  });

  it('declares every key once, with class S0 only', () => {
    const keys = DECLARED_ATTRIBUTES.map((a) => a.key);
    expect(new Set(keys).size).toBe(keys.length);
    const classes: readonly string[] = DECLARED_ATTRIBUTES.map((a) => a.dataClass);
    expect(new Set(classes)).toEqual(new Set(['S0']));
  });

  it('declares no key the shared classifier calls sensitive', () => {
    expect(DECLARED_ATTRIBUTES.filter((a) => isSensitiveKey(a.key))).toEqual([]);
  });

  it('excludes the keys the ADR rejects', () => {
    expect(isAllowedAttribute('pm.tenant.id')).toBe(false);
    expect(isAllowedAttribute('pm.request.id')).toBe(false);
    expect(isAllowedAttribute('url.full')).toBe(false);
    expect(isAllowedAttribute('db.query.text')).toBe(false);
    expect(isAllowedAttribute('pm.unlisted')).toBe(false);
  });
});

describe('scrubAttributes', () => {
  it('keeps declared keys and drops undeclared ones', () => {
    expect(
      scrubAttributes({ 'http.route': '/v1/projects/{projectId}', 'pm.attempt': 2, extra: 'x' }),
    ).toEqual({ 'http.route': '/v1/projects/{projectId}', 'pm.attempt': 2 });
  });

  it('strips presigned-URL parameters and cuts long values', () => {
    const out = scrubAttributes({
      'server.address': 'host?X-Amz-Signature=abc123',
      'error.type': 'e'.repeat(1000),
    });
    expect(JSON.stringify(out)).not.toContain('abc123');
    expect((out['error.type'] as string).length).toBe(MAX_ATTRIBUTE_VALUE_LENGTH);
  });

  it('numeric and boolean values skip the value blocklist by design', () => {
    // A number that happens to look like an Emirates ID is kept: numeric declared attributes are
    // S0 counts and codes, and the blocklist is for text. Documented in telemetry-attributes.ts.
    expect(scrubAttributes({ 'pm.attempt': 784199012345671 })).toEqual({
      'pm.attempt': 784199012345671,
    });
    expect(scrubAttributes({ 'pm.attempt': '784199012345671' })).toEqual({});
  });

  it('drops object values, and a whole array when one item cannot be exported', () => {
    expect(
      scrubAttributes({
        'pm.consumer': { a: 1 },
        'pm.event.type': ['a.b.v1', {}, 3],
        'pm.attempt': [1, 2],
      }),
    ).toEqual({ 'pm.attempt': [1, 2] });
  });

  it('never throws and only returns declared keys, for random keys and values', () => {
    const next = prng(20261207);
    const declared = DECLARED_ATTRIBUTES.map((a) => a.key);
    for (let round = 0; round < 500; round += 1) {
      const attrs: Record<string, unknown> = {};
      for (let i = 0; i < 6; i += 1) {
        const key =
          next() > 0.5 ? (declared[Math.floor(next() * declared.length)] ?? '') : randomText(next);
        attrs[key] = randomValue(next);
      }
      const out = scrubAttributes(attrs);
      for (const key of Object.keys(out)) {
        expect(isAllowedAttribute(key)).toBe(true);
        expect(isSensitiveKey(key)).toBe(false);
      }
      expect(() => JSON.stringify(out)).not.toThrow();
    }
  });

  it('never lets canary values out (bearer token, email, UAE phone)', () => {
    const canaries = [
      'Bearer eyJhbGciOiJIUzI1NiJ9.canarypayload.canarysig',
      'canary.person@example.test',
      '+971 50 123 4567',
    ];
    for (const canary of canaries) {
      const out = scrubAttributes({
        'user.comment': canary, // free text, undeclared
        'enduser.id': canary,
        'http.request.header.authorization': canary,
        'pm.unlisted': { deep: canary },
      });
      expect(out).toEqual({});
      expect(JSON.stringify(out)).not.toContain(canary);
    }
  });
});
