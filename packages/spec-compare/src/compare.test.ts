import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { byAttention, compareOffer, makerStanding } from './compare.js';
import { SpecCompareError } from './errors.js';
import type { OfferedValue, Requirement, Specification, Verdict } from './types.js';

const text = { en: 'a requirement', ar: 'متطلب' };
const vendorList = { makers: ['Aurelia Detection', 'Northpeak Safety'], orEqual: false };

type Without<T> = T extends Requirement ? Omit<T, 'clause' | 'text' | 'mandatory'> : never;
const clause = (rule: Without<Requirement>, mandatory = true): Requirement => ({
  clause: '1',
  text,
  mandatory,
  ...rule,
});

const spec = (...requirements: Requirement[]): Specification => ({ requirements, vendorList });

function verdict(rule: Without<Requirement>, offered?: OfferedValue): Verdict | undefined {
  const values: Record<string, OfferedValue> = offered === undefined ? {} : { '1': offered };
  return compareOffer(spec(clause(rule)), { values }).clauses[0]?.verdict;
}

describe('numbers', () => {
  const atLeast = { kind: 'at_least', value: 24, unit: 'h' } as const;
  const atMost = { kind: 'at_most', value: 65, unit: 'dB' } as const;

  it.each([
    [24, 'complies'],
    [30, 'better'],
    [23.99, 'deviates'],
  ] as const)('at least 24 h, offered %s', (number, expected) => {
    expect(verdict(atLeast, { number, unit: 'h' })).toBe(expected);
  });

  it.each([
    [65, 'complies'],
    [60, 'better'],
    [66, 'deviates'],
  ] as const)('at most 65 dB, offered %s', (number, expected) => {
    expect(verdict(atMost, { number, unit: 'dB' })).toBe(expected);
  });

  it('asks for exactly the value when the rule is equal', () => {
    const rule = { kind: 'equal', value: 400, unit: 'V' } as const;
    expect(verdict(rule, { number: 0.4, unit: 'kV' })).toBe('complies');
    expect(verdict(rule, { number: 415, unit: 'V' })).toBe('deviates');
  });

  it('takes both ends of a range as inside, and nothing inside as better', () => {
    const rule = { kind: 'between', min: 6, max: 8, unit: 'bar' } as const;
    expect(verdict(rule, { number: 6, unit: 'bar' })).toBe('complies');
    expect(verdict(rule, { number: 800, unit: 'kPa' })).toBe('complies');
    expect(verdict(rule, { number: 5.9, unit: 'bar' })).toBe('deviates');
    expect(verdict(rule, { number: 8.1, unit: 'bar' })).toBe('deviates');
  });

  it.each([
    [
      { kind: 'equal', value: 5, unit: 'L/s' },
      { number: 18, unit: 'm3/h' },
    ],
    [
      { kind: 'equal', value: 5, unit: 'L/s' },
      { number: 18, unit: 'm³/h' },
    ],
    [
      { kind: 'equal', value: 1, unit: 'L/s' },
      { number: 60, unit: 'L/min' },
    ],
    [
      { kind: 'equal', value: 2, unit: 'years' },
      { number: 24, unit: 'months' },
    ],
    [
      { kind: 'equal', value: 0.1, unit: 'm' },
      { number: 100, unit: 'mm' },
    ],
    [
      { kind: 'equal', value: 1, unit: 'MPa' },
      { number: 10, unit: 'bar' },
    ],
  ] as const)('converts exactly: %o against %o', (rule, offered) => {
    expect(verdict(rule, offered)).toBe('complies');
  });

  it.each([
    [{ number: 5, unit: 'kVA' }, 'kW'],
    [{ number: 5, unit: 'mW' }, 'MW'],
    [{ number: 30, unit: 'days' }, 'months'],
    [{ number: 40, unit: 'dBA' }, 'dB'],
    [{ number: 40 }, 'mm'],
  ] as const)('leaves %o against %s to a person', (offered, unit) => {
    const result = compareOffer(spec(clause({ kind: 'at_least', value: 1, unit })), {
      values: { '1': offered },
    });
    expect(result.clauses[0]).toMatchObject({ verdict: 'judge', reason: 'unit_not_comparable' });
  });

  it('leaves words offered for a number to a person', () => {
    expect(verdict(atLeast, { text: 'as required by the authority' })).toBe('judge');
  });

  it('agrees with whole-number order in any unit of one family', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 0, max: 100 }),
        (mm, m) => {
          const got = verdict(
            { kind: 'at_least', value: m, unit: 'm' },
            { number: mm, unit: 'mm' },
          );
          const expected = mm === m * 1000 ? 'complies' : mm > m * 1000 ? 'better' : 'deviates';
          expect(got).toBe(expected);
        },
      ),
    );
  });

  it('refuses a number that is not finite', () => {
    expect(() => verdict(atLeast, { number: Number.NaN, unit: 'h' })).toThrow(SpecCompareError);
  });

  it('reads very small and very large numbers exactly', () => {
    const tiny = { kind: 'at_most', value: 1e-7, unit: 'm' } as const;
    expect(verdict(tiny, { number: 1e-7, unit: 'm' })).toBe('complies');
    const huge = { kind: 'at_least', value: 1e21, unit: 'W' } as const;
    expect(verdict(huge, { number: 1e21, unit: 'W' })).toBe('complies');
  });
});

describe('lists, yes or no, standards and words', () => {
  it('matches one of a list without regard to case or spacing', () => {
    const rule = { kind: 'one_of', options: ['Class  F', 'Class H'] } as const;
    expect(verdict(rule, { text: 'class f' })).toBe('complies');
    expect(verdict(rule, { text: 'Class B' })).toBe('deviates');
    expect(verdict(rule, { text: 'Class B', claimsEquivalence: true })).toBe('judge');
    expect(verdict(rule, { number: 1 })).toBe('judge');
  });

  it('answers yes or no', () => {
    const rule = { kind: 'yes_no', expected: true } as const;
    expect(verdict(rule, { yes: true })).toBe('complies');
    expect(verdict(rule, { yes: false })).toBe('deviates');
    expect(verdict(rule, { text: 'optional extra' })).toBe('judge');
  });

  it('needs every standard, or any one of them', () => {
    const all = { kind: 'standard', standards: ['EN 54-7', 'EN 54-5'], match: 'all' } as const;
    expect(verdict(all, { standards: ['BS EN 54-7', 'en 54-5'] })).toBe('complies');
    expect(verdict(all, { standards: ['EN 54-7'] })).toBe('deviates');
    expect(verdict({ ...all, match: 'any' }, { standards: ['EN 54-7'] })).toBe('complies');
  });

  it('does not assume another standard is equivalent', () => {
    const rule = { kind: 'standard', standards: ['EN 12845'], match: 'all' } as const;
    expect(verdict(rule, { standards: ['NFPA 13'] })).toBe('deviates');
    expect(verdict(rule, { standards: ['NFPA 13'], claimsEquivalence: true })).toBe('judge');
    expect(verdict(rule, { text: 'certificate to follow' })).toBe('judge');
  });

  it('always leaves words to a person', () => {
    expect(verdict({ kind: 'judged' }, { text: 'see method statement' })).toBe('judge');
  });

  it.each([undefined, {}, { text: '   ' }, { standards: [] }, { page: 3 }] as const)(
    'calls %o missing',
    (offered) => {
      expect(verdict({ kind: 'judged' }, offered)).toBe('missing');
    },
  );

  it('does not read a clause from the prototype of the values', () => {
    const rule = { ...clause({ kind: 'judged' }), clause: 'constructor' };
    expect(compareOffer(spec(rule), { values: {} }).clauses[0]?.verdict).toBe('missing');
  });
});

describe('the vendor list', () => {
  it.each([
    [undefined, false, 'not_stated'],
    ['  ', false, 'not_stated'],
    ['aurelia  detection', false, 'listed'],
    ['Kestrel Signal Works', false, 'not_listed'],
    ['Kestrel Signal Works', true, 'equal_proposed'],
  ] as const)('maker %s with or equal %s is %s', (maker, orEqual, expected) => {
    expect(makerStanding({ ...vendorList, orEqual }, maker)).toBe(expected);
  });
});

describe('the whole comparison', () => {
  const requirements: Requirement[] = [
    { clause: '1', text, mandatory: true, kind: 'at_least', value: 2, unit: 'h' },
    { clause: '2', text, mandatory: true, kind: 'yes_no', expected: true },
    { clause: '3', text, mandatory: false, kind: 'judged' },
    { clause: '4', text, mandatory: false, kind: 'yes_no', expected: true },
    { clause: '5', text, mandatory: true, kind: 'at_least', value: 2, unit: 'h' },
    { clause: '6', text, mandatory: true, kind: 'yes_no', expected: true },
  ];
  const result = compareOffer(spec(...requirements), {
    maker: 'Northpeak Safety',
    values: {
      '1': { number: 3, unit: 'h' },
      '2': { yes: false },
      '3': { text: 'see sheet' },
      '5': { number: 2, unit: 'h' },
      '9': { yes: true },
    },
  });

  it('counts each result and the mandatory ones that are open', () => {
    expect(result.summary).toEqual({
      total: 6,
      complies: 1,
      better: 1,
      deviates: 1,
      missing: 2,
      judge: 1,
      mandatoryOpen: 2,
    });
    expect(result.maker).toBe('listed');
    expect(result.unrequested).toEqual(['9']);
  });

  it('puts what needs attention first and keeps the order of the rest', () => {
    expect(byAttention(result.clauses).map((c) => c.requirement.clause)).toEqual([
      '2',
      '4',
      '6',
      '3',
      '1',
      '5',
    ]);
    expect(result.clauses[0]?.requirement.clause).toBe('1');
  });

  it.each([
    [[clause({ kind: 'between', min: 2, max: 1, unit: 'h' })]],
    [[clause({ kind: 'one_of', options: [] })]],
    [[clause({ kind: 'standard', standards: [], match: 'all' })]],
    [[clause({ kind: 'judged' }), clause({ kind: 'judged' })]],
  ])('refuses a specification that cannot be used', (bad) => {
    expect(() => compareOffer(spec(...bad), { values: {} })).toThrow(SpecCompareError);
  });
});

describe('what a rule would wrongly call a deviation is judged', () => {
  const rating = { kind: 'at_least', value: 54, unit: 'IP' } as const;

  it.each([
    [{ number: 54, unit: 'IP' }, 'complies'],
    [{ number: 65, unit: 'IP' }, 'better'],
    [{ number: 55, unit: 'IP' }, 'better'],
    [{ number: 44, unit: 'IP' }, 'deviates'],
    // More against dust and less against water, or the other way round.
    [{ number: 63, unit: 'IP' }, 'judge'],
    [{ number: 48, unit: 'IP' }, 'judge'],
    [{ text: 'IP X5' }, 'judge'],
    [{ text: 'IPX5' }, 'judge'],
    [{ text: 'IP6X' }, 'judge'],
    [{ text: 'IP\u0666\u0665' }, 'better'],
    [{ text: 'weatherproof' }, 'judge'],
  ] as const)('reads an IP rating by its two digits: %o', (offered, expected) => {
    expect(verdict(rating, offered)).toBe(expected);
  });

  const detector = { kind: 'standard', standards: ['EN 54-7'], match: 'all' } as const;

  it.each([
    ['EN 54-7', 'complies'],
    ['BS EN 54-7', 'complies'],
    ['EN 54-\u0667', 'complies'],
    ['EN 54-7:2018', 'judge'],
    ['EN 54', 'judge'],
    ['EN 54-70', 'deviates'],
    ['EN 54-5', 'deviates'],
  ] as const)('takes a standard with a year or a part as %s: %s', (standard, expected) => {
    expect(verdict(detector, { standards: [standard] })).toBe(expected);
  });

  const form = { kind: 'one_of', options: ['Form 4b', 'Form 4a'] } as const;

  it.each([
    ['Form 4b', 'complies'],
    ['Form 4b, type 6', 'judge'],
    ['Form 4b type 6', 'judge'],
    ['Form 3b', 'deviates'],
  ] as const)('takes "%s" as %s', (offered, expected) => {
    expect(verdict(form, { text: offered })).toBe(expected);
  });

  it('never_takes_a_yes_with_a_text_beside_it_as_met', () => {
    const required = { kind: 'yes_no', expected: true } as const;
    expect(verdict(required, { yes: true, text: 'except in the car park' })).toBe('judge');
    expect(verdict(required, { yes: true, text: ' ' })).toBe('complies');
    expect(verdict(required, { yes: false, text: 'on request' })).toBe('deviates');
  });

  it.each([
    'Aurelia Detection LLC',
    'Aurelia Detection L.L.C.',
    'aurelia detection, Co. Ltd.',
    'Northpeak Safety FZ-LLC',
  ])('knows the listed maker behind "%s"', (maker) => {
    expect(makerStanding(vendorList, maker)).toBe('listed');
  });
});

describe('words beside a value that passes', () => {
  const words = { text: '30 h, standby only, not in alarm' };
  const hours = { kind: 'at_least', value: 24, unit: 'h' } as const;
  const range = { kind: 'between', min: 0, max: 55, unit: 'C' } as const;
  const rating = { kind: 'at_least', value: 54, unit: 'IP' } as const;
  const detector = { kind: 'standard', standards: ['EN 54-7'], match: 'all' } as const;

  it.each([
    ['a number that meets', hours, { number: 24, unit: 'h' }],
    ['a number that is better', hours, { number: 30, unit: 'h' }],
    ['a number inside a range', range, { number: 20, unit: 'C' }],
    ['a rating that meets', rating, { number: 54, unit: 'IP' }],
    ['a rating that is better', rating, { number: 65, unit: 'IP' }],
    ['a standard that is named', detector, { standards: ['EN 54-7'] }],
  ] as const)('leaves %s to a person', (_, rule, offered) => {
    const values = { '1': { ...offered, ...words } };
    expect(compareOffer(spec(clause(rule)), { values }).clauses[0]).toMatchObject({
      verdict: 'judge',
      reason: 'qualified',
    });
    expect(verdict(rule, { ...offered, text: ' ' })).not.toBe('judge');
  });

  it('keeps what deviates as it is', () => {
    expect(verdict(hours, { number: 12, unit: 'h', ...words })).toBe('deviates');
    expect(verdict(rating, { number: 44, unit: 'IP', ...words })).toBe('deviates');
    expect(verdict(detector, { standards: ['EN 54-5'], ...words })).toBe('deviates');
  });
});
