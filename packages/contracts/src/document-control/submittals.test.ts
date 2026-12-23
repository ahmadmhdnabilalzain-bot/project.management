import { describe, expect, it } from 'vitest';
import { createSubmittalRequestSchema, SUBMITTAL_KINDS } from './submittals.js';

describe('submittal titles in Arabic', () => {
  const create = (titleAr: string) =>
    createSubmittalRequestSchema.safeParse({ kind: SUBMITTAL_KINDS[0], titleAr });

  it.each(['\u200c', '\u200e', '\u200f', '\u061c'])('keeps the mark %j', (mark) => {
    const titleAr = `كسوة${mark} حجرية`;
    expect(create(titleAr).data?.titleAr).toBe(titleAr);
  });

  it.each(['\u202a', '\u202e', '\u2066', '\u2069', '\u200b'])('refuses %j', (hidden) => {
    expect(create(`كسوة${hidden}`).success).toBe(false);
  });

  it('still refuses an amount, with marks inside it too', () => {
    expect(create('كسوة AED\u200f 40,000').success).toBe(false);
  });
});
