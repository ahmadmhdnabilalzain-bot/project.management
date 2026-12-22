import { CANONICAL_COPY_FAILURE_CODES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import ar from '../locales/ar/errors.json';
import en from '../locales/en/errors.json';
import { copyFailureTextKey } from './copy-failure-text';

describe('the words for a file that could not be prepared', () => {
  it.each(CANONICAL_COPY_FAILURE_CODES)('has words for %s in both languages', (code) => {
    expect(copyFailureTextKey(code)).toBe(`copy.${code}`);
    for (const locale of [en, ar]) expect(Object.keys(locale.copy)).toContain(code);
  });

  it('has no words for a code that no job ends with', () => {
    expect(Object.keys(en.copy).sort()).toEqual([...CANONICAL_COPY_FAILURE_CODES].sort());
  });

  it('gives the general words for a code this build does not know', () => {
    expect(copyFailureTextKey('SOMETHING_NEWER')).toBe('copy.FAILED');
  });
});
