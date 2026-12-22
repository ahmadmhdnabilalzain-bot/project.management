import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../audit/canonical-json.js';
import { exceedsBodyDepth } from './body-depth.interceptor.js';

/** `levels` containers, the body itself included, with a value inside the innermost. */
const nested = (levels: number): unknown => (levels === 0 ? 1 : [nested(levels - 1)]);
const fingerprinted = (body: unknown): boolean => {
  try {
    canonicalJson({ body });
    return true;
  } catch {
    return false;
  }
};

describe('how deep a request body may nest', () => {
  it('refuses exactly what the request fingerprint cannot hash', () => {
    for (let levels = 0; levels <= 40; levels += 1) {
      expect(exceedsBodyDepth(nested(levels)), String(levels)).toBe(!fingerprinted(nested(levels)));
    }
  });

  it('walks a nesting that would overflow a recursive walk', () => {
    let deep: unknown = 1;
    for (let level = 0; level < 100_000; level += 1) deep = { deep };

    expect(exceedsBodyDepth(deep)).toBe(true);
  });

  it('leaves raw bytes and an absent body alone', () => {
    expect(exceedsBodyDepth(Buffer.alloc(1000))).toBe(false);
    expect(exceedsBodyDepth(undefined)).toBe(false);
  });
});
