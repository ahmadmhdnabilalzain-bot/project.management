import { describe, expect, it } from 'vitest';
import { scanForMoney } from './scan.js';
import { blankSiteTerms, SITE_TERM_RULES } from './site-terms.js';

const HARMLESS = [
  'PTW-AED-0012',
  'Form AED-01 rev 2',
  'Panel DB/AED/1',
  'Unit 12 in AED room',
  'Cabinet in AED 1',
  'Block 4 | AED station',
  '50 m in Dh zone',
];

/** Close to a site term, but the letters can be a price: refused. */
const STILL_MONEY = [
  'AED-500',
  'AED-0.50',
  'AED-01.50',
  'AED-0 500',
  '500 AED-01',
  '500k AED-01',
  '500 in AED-01',
  'AED/500',
  'DB/AED/500',
  'DB/AED/1,000',
  '500 AED cabinet',
  '500 AED room rate',
  'AED 500 per room',
  'Room rate: AED 500',
  'Cabinet in AED 50',
  'Cabinet in AED 1,000',
  'Cabinet in AED 1 million',
  'Cabinet in AED 1 000',
  'Box in AED 5/-',
  'Sum in AED 1',
];

/** Spellings that passed before. */
const SPELLINGS = [
  'AEDs 500',
  'AED...500',
  'AED\u2026500',
  'AED .. 500',
  'Dh...500',
  '\u201cAED\u201d 500',
  'AED \u201c500\u201d',
  '\u00abAED\u00bb 500',
  '500 \u201cAED\u201d',
  '500 \u0641\u0644\u0633\u0627\u064b',
  'A\u00c9D 500',
  'AE\u1e0a 500',
  'A\u0301ED 500',
  '500 AE\u0323D',
  '500 d\u00efrhams',
];

describe('the site meanings of "AED"', () => {
  it.each(HARMLESS)('lets %j through', (text) => {
    expect(scanForMoney(text)).toEqual({ clean: true });
  });

  it.each(STILL_MONEY)('still refuses %j', (text) => {
    expect(scanForMoney(text).clean).toBe(false);
  });

  it.each(SITE_TERM_RULES)('needs the rule $id', ({ source }) => {
    const rule = new RegExp(source, 'iu');

    expect(HARMLESS.some((text) => rule.test(text))).toBe(true);
  });

  it('keeps the length, so that match positions stay true', () => {
    for (const text of HARMLESS) {
      expect(blankSiteTerms(text)).toHaveLength(text.length);
    }
  });
});

describe('spellings of an amount', () => {
  it.each(SPELLINGS)('refuses %j', (text) => {
    expect(scanForMoney(text).clean).toBe(false);
  });

  it('refuses a text that folds to more than twice the limit', () => {
    const result = scanForMoney('\ufdfa'.repeat(2000));

    expect(result).toMatchObject({ clean: false, match: { ruleId: 'MG-LENGTH' } });
  });
});
