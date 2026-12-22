import { describe, expect, it } from 'vitest';
import { scanForMoney } from './scan.js';

const refused = (text: string): boolean => !scanForMoney(text).clean;

describe('ways round the guard that must be refused', () => {
  it.each([
    ['a hyphen, U+2010', 'AED\u2010500'],
    ['a non-breaking hyphen', 'AED\u2011500'],
    ['a figure dash', 'AED \u2012 500'],
    ['a horizontal bar', 'AED \u2015 500'],
    ['a dash then an approximation mark', 'AED - ~ 500'],
    ['an asymptotic equality mark', 'AED \u2243 500'],
    ['at least', 'AED \u2265500'],
    ['at most', 'AED \u2264 500'],
    ['plus or minus', 'AED \u00b1500'],
    ['square brackets round the code', '[AED] 500'],
    ['square brackets round the number', 'AED [500]'],
    ['brackets round the code after the number', '500 (AED)'],
    ['square brackets round the code after the number', '500 [AED]'],
    ['the "only" suffix', '500/= AED'],
    ['the word approx', 'AED approx 500'],
    ['the word approx with a stop', 'AED Approx. 500'],
    ['the word circa', 'AED circa 500'],
    ['a leading decimal point', 'AED .75'],
    ['a stop glued to the code', 'AED.500'],
    ['markdown emphasis on the number', 'AED **500**'],
    ['markdown emphasis on the code', '**AED** 500'],
    ['an underscore', 'AED_500'],
    ['a slash', 'AED/500'],
    ['quotes', 'AED "500"'],
    ['Dhs with a dash', 'Dhs-500'],
    ['Dh with an en dash', 'Dh\u2013500'],
    ['Dh with an em dash', 'Dh\u2014500'],
    ['the UAE dirham sign before', '\u20c3 500'],
    ['the UAE dirham sign after', '500\u20c3'],
    ['the Saudi riyal sign', '\u20c1500'],
    ['a zero-width space between code and number', 'AED\u200b500'],
    ['a no-break space between number and code', '500\u00a0AED'],
    ['an Arabic letter mark', '\u062f\u0631\u0647\u0645\u061c500'],
    ['a variation selector', 'AED\ufe0f500'],
    ['a combining grapheme joiner', 'AE\u034fD 500'],
    ['a Mongolian vowel separator', 'AED\u180e500'],
    ['a tag character', 'AED\u{e0020}500'],
    ['thousands as k before a code', '5k AED'],
    ['thousands as k after a code', 'AED 5k'],
    ['millions as m before a code', '1.2m AED'],
    ['millions as m after a code', 'AED 1.2m'],
    ['markdown emphasis, number first', '**500** AED'],
    ['underscores, number first', '_500_ AED'],
    ['quotes, number first', '"500" AED'],
    ['a tight dash, number first', '500-AED'],
    ['a tight en dash, number first', '500\u2013AED'],
    ['a slash, number first', '500/AED'],
    ['an underscore, number first', '500_AED'],
    ['approx, number first', '500 approx AED'],
    ['emphasis round a magnitude', '**5k** AED'],
    ['emphasis between magnitude and code', '5 million** AED'],
    ['the suffix before Dh', '500/- Dh'],
    ['emphasis before Dh', '**500** Dh'],
    ['a supplementary variation selector', 'AED\u{e0100}500'],
    ['a deprecated format character', 'AED\u206a500'],
    ['a Hangul filler', 'AE\u3164D 500'],
    ['a filler standing for a space before the code', 'cost\u3164AED 500'],
    ['a zero-width space standing for a space', 'cost\u200bAED\u200b500'],
    ['a filler standing for a space after the code', '500 AED\u3164each'],
    ['many spaces, number first', `500${' '.repeat(40)}AED`],
    ['many line breaks, number first', `500${'\n'.repeat(12)}AED`],
    ['a long run of emphasis', `500 ${'*'.repeat(40)} AED`],
    ['a plus after the number', '500+ AED'],
    ['braces round the code', '500 {AED}'],
    ['braces round the number', 'AED {500}'],
    ['quotes inside brackets', '500 ("AED")'],
    ['emphasis inside brackets', '500 (**AED**)'],
    ['invisible characters in both roles at once', 'xx\u200bAE\u200bD 500'],
    ['invisible characters in both roles, number first', 'fee\u200b500\u200bA\u200bED\u200bnow'],
    ['an invisible character inside a number', 'AED 1\u200b000'],
    ['an invisible character inside a magnitude', '5 mil\u200blion AED'],
    ['an invisible character inside the Arabic sign', '\u062f\u200b.\u0625 500'],
    ['spaces and invisible characters taking turns', `500${' \u200b'.repeat(30)}AED`],
    ['an invisible character inside approx', 'AED appr\u200box 500'],
    ['an invisible character inside circa', '500 cir\u200bca AED'],
    ['an invisible character after a leading stop', 'AED .\u200b75'],
    ['an invisible character inside the suffix', '500/\u200b- Dh'],
    ['approx split, beside a word glued to the code', 'xx\u200bAED appr\u200box 500'],
    ['a leading stop split, beside a glued word', 'xx\u200bAED .\u200b75'],
    ['the suffix split, beside a glued word', 'xx\u200b500/\u200b- Dh'],
    ...['*', '_', '~', '=', '"', "'"].map((mark): [string, string] => [
      `${mark} taking turns with invisible characters`,
      `500 ${`${mark}\u200b`.repeat(30)} AED`,
    ]),
    ...['*', '_', '~'].map((mark): [string, string] => [
      `${mark} taking turns, with a word glued by an invisible character`,
      `fee\u200bAED ${`${mark}\u200b`.repeat(30)}500`,
    ]),
    ['the suffix split after the slash, beside a glued word', '500/\u200b- AED\u200bnow'],
    ['approx split before its stop, beside a glued word', 'fee\u200bAED approx\u200b. 500'],
    ['a tight dash after an invisible slash', '500/\u200b\u2013AED'],
    ['the suffix with an en dash', '500/\u2013 AED'],
    ['the suffix with an en dash and the short code', '500/\u2013 Dh'],
    // Every place in an amount where an invisible character can sit, with a glued word as well.
    ...[
      '500/- AED',
      'AED approx. .75',
      'AED circa 1,000',
      '(AED) 500',
      '5 million AED',
      '500-AED',
    ].flatMap((amount) =>
      Array.from(amount.slice(1), (_character, at): [string, string] => [
        `"${amount}" split at ${String(at + 1)}`,
        `fee\u200b${amount.slice(0, at + 1)}\u200b${amount.slice(at + 1)}\u200bnow`,
      ]),
    ),
  ])('refuses %s', (_label, text) => {
    expect(refused(text)).toBe(true);
  });
});

describe('site text that must not trigger', () => {
  it.each([
    ['a volume', '12 m3 of concrete'],
    ['a length', '500 m of cable'],
    ['a thickness', '200 mm slab, 25 mm cover'],
    ['a weight', '500 kg per pallet'],
    ['a bare 5k', '5k lux at desk level'],
    ['a bare 1.2m', 'Barrier 1.2m high'],
    ['a count', 'Block A, 5 floors, 12 nos. doors'],
    ['a percentage', 'T&C 100% complete'],
    ['a diameter', 'Pipe \u00d8500'],
    ['a drawing number', 'Drawing A-500 rev 3'],
    ['a Dh drawing code', 'DH-12 and DH-500 rev B'],
    ['a Dh drawing code with a slash', 'DH/12'],
    ['a Dh drawing code with an underscore', 'DH_12'],
    ['a Dh drawing code with a non-breaking hyphen', 'DH\u201112'],
    ['a record number', 'RFI-0042 and NCR 15'],
    ['a grid reference', 'Grid 5/D-6'],
    ['an ISO date', '2026-12-21'],
    ['a slashed date', '21/12/2026 at 09:30'],
    ['a clause number', 'Clause 5.000.2 and clause 12.3 (e)'],
    ['the defibrillator without a number beside it', 'the AED (defibrillator) on floor 2'],
    ['a defibrillator heading', 'On level 2, AED cabinets are fitted'],
    ['a number beside a bracketed remark that starts with a code', 'Level 2 (AED station)'],
    ['a level before a spaced dash', 'Level 2 - AED cabinet'],
    ['a level before a colon', 'On level 2: AED cabinets'],
    ['a count before a comma', 'On level 2, AED cabinets'],
    ['a sentence end before the code', 'Gate 3. AED cabinet'],
    ['a drawing number before a Dh code', '500-DH rev B'],
    ['a word ending in approx', 'AED cabinet, approx 5 m from the lift'],
  ])('passes %s', (_label, text) => {
    expect(scanForMoney(text)).toEqual({ clean: true });
  });
});

describe('running time on hostile input', () => {
  const SIZE = 200_000;
  const repeatTo = (unit: string): string => unit.repeat(Math.ceil(SIZE / unit.length));

  it.each([
    ['separators after one token', `AED${repeatTo('- ~[*_')}x1`],
    ['approx repeated', `AED ${repeatTo('approx.')}x1`],
    ['many tokens with long gaps', repeatTo(`AED${' '.repeat(500)}`) + '1'],
    ['a long chain of digit groups', `${repeatTo('1,')} x`],
    ['one long number', `${repeatTo('1')} x`],
    ['digits split by spaces', repeatTo('1   ')],
    ['dense tokens', `${repeatTo('AED:')}x1`],
    ['dense symbols', `${repeatTo('$ ')}x1`],
    ['dense Arabic words', `${repeatTo('\u062f\u0631\u0647\u0645 ')} 1`],
    ['numbers with decoration and no code', repeatTo('1** ')],
    ['numbers with approximation words', repeatTo('1 approx ')],
    ['numbers with magnitudes and no code', repeatTo('1 million** ')],
    ['ambiguous "/=" runs round a magnitude', repeatTo(`5${'/='.repeat(8)}k${'/='.repeat(8)} `)],
    ['ambiguous "/-" runs round a magnitude', repeatTo(`5${'/-'.repeat(8)}k${'/-'.repeat(8)} `)],
    ['long "/=" runs', repeatTo(`5${'/='.repeat(40)}x `)],
    ['only ignored characters', `${repeatTo('\u200b')}1`],
  ])('stays fast on %s', (_label, text) => {
    const started = performance.now();
    scanForMoney(text);
    // Linear scans take well under 200 ms; a quadratic one takes many seconds at this size.
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
