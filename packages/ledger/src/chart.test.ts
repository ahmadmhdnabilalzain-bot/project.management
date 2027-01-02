import { describe, expect, it } from 'vitest';
import { buildChart, type Account } from './chart.js';
import { ACCOUNTS } from './test-books.js';

const problemsOf = (accounts: readonly Account[]): unknown => {
  try {
    buildChart(accounts);
    return [];
  } catch (error) {
    return (error as { problems: unknown }).problems;
  }
};
const retained = ACCOUNTS.find((one) => one.control === 'retained_earnings') as Account;

describe('a chart of accounts', () => {
  it('is found by code', () => {
    expect(buildChart(ACCOUNTS).get('1100')?.control).toBe('receivable');
  });

  it('refuses a code used twice and a blank name', () => {
    const one: Account = { code: '1', nameEn: ' ', nameAr: 'ا', type: 'asset' };
    expect(problemsOf([retained, one, one])).toEqual([
      { code: 'NAME_REQUIRED', account: '1' },
      { code: 'DUPLICATE_CODE', account: '1' },
      { code: 'NAME_REQUIRED', account: '1' },
    ]);
  });

  it.each(['code', 'nameEn', 'nameAr'] as const)('refuses a blank %s', (field) => {
    const blank: Account = { code: '1', nameEn: 'x', nameAr: 'x', type: 'asset', [field]: ' ' };
    expect(problemsOf([retained, blank])).toMatchObject([{ code: 'NAME_REQUIRED' }]);
  });

  it.each([
    ['receivable', 'liability'],
    ['payable', 'asset'],
    ['bank', 'expense'],
    ['output_tax', 'asset'],
    ['input_tax', 'liability'],
    ['retained_earnings', 'asset'],
  ] as const)('refuses a %s account that is a %s', (control, type) => {
    const wrong: Account = { code: '9', nameEn: 'x', nameAr: 'x', type, control };
    const others = control === 'retained_earnings' ? [] : [retained];
    expect(problemsOf([...others, wrong])).toContainEqual({
      code: 'CONTROL_TYPE_MISMATCH',
      account: '9',
    });
  });

  it('has exactly one account for retained earnings', () => {
    const none = ACCOUNTS.filter((one) => one !== retained);
    expect(problemsOf(none)).toEqual([{ code: 'ONE_RETAINED_EARNINGS_ACCOUNT' }]);
    expect(problemsOf([...ACCOUNTS, { ...retained, code: '3101' }])).toEqual([
      { code: 'ONE_RETAINED_EARNINGS_ACCOUNT' },
    ]);
  });
});
