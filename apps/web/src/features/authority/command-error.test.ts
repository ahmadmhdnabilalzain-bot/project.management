import { describe, expect, it } from 'vitest';
import ar from '../../locales/ar/authority.json';
import en from '../../locales/en/authority.json';
import { WORDED_REFUSALS } from './command-error';

describe('the words of a refused change', () => {
  it.each(Object.entries({ en, ar }))('are there in %s for every code', (_, locale) => {
    expect(Object.keys(locale.problem).sort()).toEqual([...WORDED_REFUSALS].sort());
  });
});
