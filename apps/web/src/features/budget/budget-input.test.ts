import { describe, expect, it } from 'vitest';
import { readDraft } from './code-dialog';
import { formatSigned, readAmount } from './money';

const draft = { code: ' a-1 ', name: ' Concrete ', budget: '12.50', forecast: '' };

describe('what a budget form sends', () => {
  it('is the code in capitals, the name trimmed and the amounts in fils', () => {
    expect(readDraft(draft, 'AED')).toEqual({ code: 'A-1', name: 'Concrete', budgetMinor: 1250 });
    expect(readDraft({ ...draft, forecast: '20' }, 'AED')).toMatchObject({ forecastMinor: 2000 });
  });

  it.each([
    { code: 'two words' },
    { name: '  ' },
    { budget: '' },
    { budget: 'about 5' },
    { forecast: '1,5' },
  ])('is nothing while %o is wrong', (change) => {
    expect(readDraft({ ...draft, ...change }, 'AED')).toBeUndefined();
  });

  it('takes no amount above what a line holds', () => {
    expect(readAmount('100000000000', 'AED')).toBe(10_000_000_000_000);
    expect(readAmount('100000000000.01', 'AED')).toBeNull();
  });
});

describe('what is left to complete', () => {
  it('carries its sign when more is committed than forecast', () => {
    expect(formatSigned(-5, 'AED', 'en')).toMatch(/-.*AED\s0\.05/u);
    expect(formatSigned(5, 'AED', 'en')).not.toContain('-');
  });
});
