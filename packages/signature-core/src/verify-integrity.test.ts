import * as crypto from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { codes, makeFixture } from './test-support.js';

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof crypto>();
  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

describe('column HMAC comparison', () => {
  it('compares_every_present_column_in_constant_time', async () => {
    const { input } = await makeFixture();
    vi.mocked(crypto.timingSafeEqual).mockClear();
    expect(codes(input)).toEqual([]);
    // Five columns have bytes; geoEnc is absent.
    expect(crypto.timingSafeEqual).toHaveBeenCalledTimes(5);
    for (const [left, right] of vi.mocked(crypto.timingSafeEqual).mock.calls) {
      expect([left.byteLength, right.byteLength]).toEqual([32, 32]);
    }
  });
});
