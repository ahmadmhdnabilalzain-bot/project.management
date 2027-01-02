import { describe, expect, it } from 'vitest';
import { quantityOf, westernDigits } from './digits';

describe('westernDigits', () => {
  it('reads_arabic_and_persian_digits_and_the_arabic_decimal_mark', () => {
    expect(westernDigits(' ١٢٣٫٤ ')).toBe('123.4');
    expect(westernDigits('۵۶')).toBe('56');
  });
});

describe('quantityOf', () => {
  it('reads_what_was_typed', () => {
    expect(quantityOf('٩٨٠')).toBe(980);
    expect(quantityOf('12.5')).toBe(12.5);
  });

  it('never_reads_an_empty_field_as_zero', () => {
    expect(quantityOf('   ')).toBeNaN();
    expect(quantityOf('ten')).toBeNaN();
  });
});
