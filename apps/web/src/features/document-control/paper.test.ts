import { describe, expect, it } from 'vitest';
import { paperOf } from './paper';

describe('the paper a sheet is printed on', () => {
  it.each([
    ['1189x841', { name: 'A0', landscape: true }],
    ['594x841', { name: 'A1', landscape: false }],
    ['421x296', { name: 'A3', landscape: true }],
  ])('is the ISO size a sheet of %s mm fits', (sheet, expected) => {
    expect(paperOf(sheet)).toEqual(expected);
  });

  it('is nothing for another size or an answer without one', () => {
    expect(paperOf('500x300')).toBeUndefined();
    expect(paperOf(null)).toBeUndefined();
  });
});
