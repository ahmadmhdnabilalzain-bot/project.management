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
  '15,000 in AED box',
  '5,000/- in AED room',
  '50,000+ in AED room',
  '500 approx in AED room',
  '500 approx. in AED room',
  '3 hundred thousand in AED room',
  '3 hundred thousand AED',
  '3 hundred thousand AEDs',
  '500 approx AED-05',
  '500 approx. AED',
  '5k approx. dirhams',
  '500 approx. AEDs',
  '5k in AED room',
  '500 in AED room',
  '50,000 in AED room rate',
  '2.5 million in Dh zone',
  '\u0665 \u0645\u0644\u064a\u0648\u0646 in AED room',
  '1,500 | AED station',
  '50,000 in AED\nZone B',
  'AED-0500000',
  'AED-05 million',
  'AED-05 \u0645\u0644\u064a\u0648\u0646',
  'AED-01 500',
  "AED-01'500",
  'AED-01 - 500',
  '500k/AED/1',
  'Cost/AED/50',
  '500 DB/AED/1',
  'DB/AED/1 \u0645\u0644\u064a\u0648\u0646',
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

/** An exemption must never let through an amount the guard reads without it. */
describe('the exemptions read an amount as the guard does', () => {
  const numbers = ['500', '5,000', '2.5', '5'];
  const gaps = [' ', ' /- ', '+ ', ' approx. ', ' approx ', ' circa ', ' ** ', '/= '];
  const magnitudes = [
    '',
    'thousand',
    'million',
    'hundred thousand',
    '\u0645\u0644\u064a\u0648\u0646',
  ];
  const contexts = ['in AED room', '| AED station', 'AED-05', 'DB/AED/1'];
  const amounts = numbers.flatMap((number) =>
    gaps.flatMap((before) =>
      magnitudes.flatMap((magnitude) =>
        gaps.map((after) => `${number}${before}${magnitude}${magnitude === '' ? '' : after}`),
      ),
    ),
  );

  /** On purpose: "Unit 12 in AED room" names a place, so a bare small number passes there. */
  const isLabel = (context: string, amount: string): boolean =>
    /AED (?:room|station)$/.test(context) &&
    amount.startsWith('5') &&
    !/^5(?:00|,)/.test(amount) &&
    !/thousand|million|\u0645/.test(amount);

  it.each(contexts)('before %j', (context) => {
    const passed = [...new Set(amounts)].filter(
      (amount) =>
        !isLabel(context, amount) &&
        !scanForMoney(`${amount} AED`).clean &&
        scanForMoney(`${amount} ${context}`).clean,
    );

    expect(passed).toEqual([]);
  });
});

describe('an amount written with "/-" or an attached "m"', () => {
  it.each(['5,000/- in AED room', '5k-in AED room', '5m in AED room'])('refuses %j', (text) => {
    expect(scanForMoney(text).clean).toBe(false);
  });
});

describe('a scaled number beside "AEDs"', () => {
  it.each([
    '50k AEDs',
    'AEDs 5 million',
    'AEDs: 2 bn',
    '5 \u0645\u0644\u064a\u0648\u0646 AEDs',
    'AEDs 5 \u0645\u0644\u064a\u0648\u0646',
  ])('refuses %j', (text) => {
    expect(scanForMoney(text).clean).toBe(false);
  });

  it.each(['2 AEDs 30 m apart', 'AEDs 30 m from the gate'])('reads "m" as metres in %j', (text) => {
    expect(scanForMoney(text)).toEqual({ clean: true });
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
