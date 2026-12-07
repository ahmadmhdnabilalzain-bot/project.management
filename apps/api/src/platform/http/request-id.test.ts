import { describe, expect, it } from 'vitest';
import { createRequestIdResolver } from './request-id.js';

const fixedGenerator = () => 'generated-id';

describe('createRequestIdResolver', () => {
  it('accepts a well-formed inbound x-request-id', () => {
    const resolve = createRequestIdResolver(fixedGenerator);

    expect(resolve({ headers: { 'x-request-id': 'abc-123_DEF.9' } })).toBe('abc-123_DEF.9');
  });

  it('generates an id when the header is absent', () => {
    const resolve = createRequestIdResolver(fixedGenerator);

    expect(resolve({ headers: {} })).toBe('generated-id');
  });

  it.each([
    ['contains whitespace', 'has space'],
    ['contains a newline (log forging)', 'abc\n{"level":"fatal"}'],
    ['is empty', ''],
    ['is too long', 'a'.repeat(129)],
  ])('ignores an inbound id that %s', (_reason, inbound) => {
    const resolve = createRequestIdResolver(fixedGenerator);

    expect(resolve({ headers: { 'x-request-id': inbound } })).toBe('generated-id');
  });

  it('returns the same id for the same request object', () => {
    let counter = 0;
    const resolve = createRequestIdResolver(() => `id-${String(++counter)}`);
    const request = { headers: {} };

    expect(resolve(request)).toBe('id-1');
    expect(resolve(request)).toBe('id-1');
    expect(resolve({ headers: {} })).toBe('id-2');
  });
});
