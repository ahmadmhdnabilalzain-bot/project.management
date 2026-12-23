import { describe, expect, it } from 'vitest';
import { HOSTILE_LIMIT_UNITS, costInReferenceUnits } from './cpu-cost.test-support.js';
import { MONEY_GUARD_MAX_LENGTH, scanForMoney } from './scan.js';

/**
 * Every currency token, kept from any number by semicolons: each row passes the token test and
 * its full pattern has to read the whole text.
 */
const ALL_TOKENS =
  'AED;USD;EUR;GBP;SAR;QAR;KWD;BHD;OMR;INR;PKR;EGP;Dhs;Dh;dirham;dollar;euro;fils;dinar;riyal;rupee;$;€;£;₹;﷼;⃃;⃁;د.ا;درهم;دولار;يورو;ريال;دينار;جنيه;فلس;روبيه;';

const repeatTo = (unit: string): string =>
  unit.repeat(Math.ceil(MONEY_GUARD_MAX_LENGTH / unit.length)).slice(0, MONEY_GUARD_MAX_LENGTH);

// A longer text is refused unread (`scan-review.test.ts`), so this is the whole worst case.
describe('cost of hostile input of the maximum length', () => {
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
    ['every token present and none matching', repeatTo(`${ALL_TOKENS}0" k=;`)],
    ['every token among long digit runs', repeatTo(`${ALL_TOKENS}${'5 '.repeat(20)}`)],
    ['Arabic magnitude beside tokens', repeatTo('0" k\u062f\u0631\u0647\u0645=Dh;')],
    ['invisible characters between letters', repeatTo('a\u200bb 5 ~~~~ ')],
    ['both readings of a folded text', `\u00aa${repeatTo(`${ALL_TOKENS}0" k=;`)}`],
    [
      'every letter form, read five ways',
      `\u1d43 \uff41 \u{1d41a} ${repeatTo(`${ALL_TOKENS}0" k=;`)}`,
    ],
    // One character that folds to eighteen, the largest expansion Unicode has.
    // Just inside the folded limit: the most text that is still scanned.
    ['the longest compatibility expansion', `${'\ufdfa'.repeat(550)} 1`],
    ['dot runs after one token', `AED${repeatTo('. ')}x1`],
    ['folded separators that match two ways', `AED${'\u2a74'.repeat(6_600)}x1`],
    ['ellipses after one token', `Dh ${'\u2026'.repeat(6_600)}x1`],
    [
      'folded separators read in every letter form',
      `AED\u1d43 \uff21ED${'\u2a74'.repeat(6_000)}x1`,
    ],
    ['approx with full stops', `AED ${repeatTo('approx.. ')}x1`],
    ['full stops round site terms', repeatTo('1 approx.......... thousand....... in AED room ')],
    ['bracketed words before a number', `AED ${repeatTo('(approx)')}x1`],
    ['unclosed brackets of words', repeatTo(`AED (${'five '.repeat(30)}`) + ' 1'],
    ['bracketed words after many numbers', repeatTo(`5 (${'five '.repeat(20)}) `)],
    ['bracketed words and every token', repeatTo(`${ALL_TOKENS}5 (five thousand) 0" `)],
    ['brackets searched for a number word', repeatTo(`5 (${'x '.repeat(80)}`) + ' AED'],
    ['brackets of near number words', repeatTo(`AED (${'fiv thousan الفني '.repeat(9)}) `) + '1'],
    ['nationality words without a currency', repeatTo('500 US 500 Saudi U.S. dolla 1 ')],
    ['many near site terms', repeatTo('1 | AED station in AED room DB/AED/1 AED-01 ')],
  ])('stays within the bound on %s', (_label, text) => {
    const hostile = text.slice(0, MONEY_GUARD_MAX_LENGTH);
    expect(hostile.length).toBeLessThanOrEqual(MONEY_GUARD_MAX_LENGTH);
    expect(costInReferenceUnits(() => scanForMoney(hostile))).toBeLessThan(HOSTILE_LIMIT_UNITS);
  });
});
