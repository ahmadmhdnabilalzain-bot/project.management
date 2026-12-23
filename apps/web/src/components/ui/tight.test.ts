import { describe, expect, it } from 'vitest';
import { isTight } from './tight';

describe('what a table never breaks', () => {
  it.each([
    '30 Dec 2026',
    '30 ديسمبر 2026',
    'TC-01',
    '999-PLN-0001',
    'MT-SHD-AR-021',
    'WIR/2026.14',
    '486,300',
    '54%',
    '12 days',
  ])('keeps %s on one line', (text) => {
    expect(isTight(text)).toBe(true);
  });

  it.each(['Ironbark Contracting LLC', 'Porcelain floor tile to lift lobbies', ''])(
    'lets "%s" wrap',
    (text) => {
      expect(isTight(text)).toBe(false);
    },
  );
});
