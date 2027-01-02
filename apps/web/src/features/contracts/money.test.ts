import { describe, expect, it } from 'vitest';
import { amountText, formatAmount, parseAmount } from './money';

describe('amounts', () => {
  it.each([
    ['84000000', 8_400_000_000],
    ['84,000,000.50', 8_400_000_050],
    [' 1 200.5 ', 120_050],
    ['٨٤٠٠', 840_000],
    ['0', 0],
    ['1,250,000', 125_000_000],
    ['١٬٠٠٠٫٥', 100_050],
    ['١٬٢٥٠٬٠٠٠', 125_000_000],
    ['١ ٢٠٠', 120_000],
  ])('reads_%s_as_whole_fils', (typed, minor) => {
    expect(parseAmount(typed, 'AED')).toBe(minor);
  });

  it.each(['', '-5', '12.345', '1e6', 'ten', '1.2.3', '999999999999999999'])(
    'refuses_%s',
    (typed) => {
      expect(parseAmount(typed, 'AED')).toBeNull();
    },
  );

  // A decimal comma, or a separator out of place: reading past it would save another amount.
  it.each([
    '1000,50',
    '84000000,00',
    '12,5',
    '1000٬50',
    '١٠٠٠,٥٠',
    '1,00,000',
    '0,500',
    '1,000 000',
    '1,000,',
    ',500',
    '1.000,50',
    '1000.5,0',
  ])('refuses_%s_rather_than_drop_a_separator', (typed) => {
    expect(parseAmount(typed, 'AED')).toBeNull();
  });

  it('keeps_the_three_decimals_of_a_dinar', () => {
    expect(parseAmount('1.234', 'KWD')).toBe(1234);
  });

  it('writes_an_amount_to_the_last_fils', () => {
    expect(formatAmount(Number.MAX_SAFE_INTEGER, 'AED', 'en-AE-u-nu-latn')).toContain(
      '90,071,992,547,409.91',
    );
  });
});

describe('an amount below zero', () => {
  it.each([
    [-5, '-0.05'],
    [-50, '-0.50'],
    [-125_050, '-1250.50'],
  ])('writes_%s_fils_with_the_sign_in_front', (minor, text) => {
    expect(amountText(minor, 'AED')).toBe(text);
    expect(formatAmount(minor, 'AED', 'en')).not.toContain('NaN');
  });
});
