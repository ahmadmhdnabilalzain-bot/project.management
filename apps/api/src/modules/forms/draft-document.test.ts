import { describe, expect, it } from 'vitest';
import { MAX_DOCUMENT_DEPTH, parseDraftDocument } from './draft-document.js';

const document = { key: 'quality.wir', kind: 'checklist' };
const nested = (levels: number): unknown => (levels === 0 ? 'leaf' : [nested(levels - 1)]);
const messageOf = (input: Record<string, unknown>): string => {
  try {
    parseDraftDocument(input);
  } catch (error) {
    return JSON.stringify((error as { fieldErrors: unknown }).fieldErrors);
  }
  return 'accepted';
};

describe('what may be stored as a draft', () => {
  it('accepts an unfinished definition with a key and a kind', () => {
    expect(parseDraftDocument(document)).toEqual(document);
  });

  it('allows the deepest nesting and refuses one level more', () => {
    // The document itself is level one.
    expect(messageOf({ ...document, a: nested(MAX_DOCUMENT_DEPTH - 1) })).toBe('accepted');
    expect(messageOf({ ...document, a: nested(MAX_DOCUMENT_DEPTH) })).toContain('Nest at most');
  });

  it('survives a nesting that would overflow a recursive walk', () => {
    let deep: unknown = 'leaf';
    for (let level = 0; level < 100_000; level += 1) deep = [deep];

    expect(messageOf({ ...document, deep })).toContain('Nest at most');
  });

  it.each([
    ['a __proto__ key', JSON.parse('{"__proto__":{}}') as Record<string, unknown>],
    ['a prototype key in a list', { list: [{ prototype: 1 }] }],
    ['a NUL in a property name', { 'a\u0000': 1 }],
    ['an unpaired surrogate', { note: '\udfff' }],
    ['a number that is not finite', { n: Number.POSITIVE_INFINITY }],
  ])('refuses %s', (_name, extra) => {
    expect(messageOf({ ...document, ...extra })).not.toBe('accepted');
  });

  it.each([
    [{ kind: 'checklist' }, 'document.key'],
    [{ key: 'Quality', kind: 'checklist' }, 'document.key'],
    [{ key: 'quality' }, 'document.kind'],
    [{ key: 'quality', kind: 'a.b' }, 'document.kind'],
  ])('names what is wrong with %j', (input, path) => {
    expect(messageOf(input)).toContain(path);
  });
});

describe('the size a document takes in jsonb', () => {
  it.each<[string, unknown]>([
    ['huge numbers, which jsonb writes out in full', Array<number>(2000).fill(1e300)],
    ['tiny numbers, likewise', Array<number>(2000).fill(1e-300)],
  ])('refuses %s', (_name, padding) => {
    expect(messageOf({ ...document, padding })).toContain('stored');
  });

  it('accepts the same count of ordinary numbers', () => {
    expect(messageOf({ ...document, padding: Array<number>(2000).fill(1.5) })).toBe('accepted');
  });
});
