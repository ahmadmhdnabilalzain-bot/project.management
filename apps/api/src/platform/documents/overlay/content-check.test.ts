import { describe, expect, it } from 'vitest';
import { checkContent } from './content-check.js';

const check = (content: string) => checkContent(Buffer.from(content, 'latin1')).closers;

describe('what a content stream leaves open', () => {
  it.each([
    ['', ''],
    ['q 1 0 0 1 5 5 cm Q', ''],
    ['(Q Q \\) EMC) Tj <5120> Tj % Q Q\n/Q gs [(a) -3 (Q)] TJ', ''],
    ['/OC /L BDC /Tag <</MCID 0>> BDC EMC EMC', ''],
    ['q q 1 g', 'Q Q'],
    ['q BT /OC /L BDC', 'EMC ET Q'],
    ['ET', ''],
    ['+1 -2.5 .5 3. 007 0 0 m true false null', ''],
  ])('closes %j with %j', (content, closers) => {
    expect(check(content)).toBe(closers);
  });

  it.each([
    'Q',
    'q Q Q',
    'EMC',
    'QQ',
    '1.2.3 m',
    'q [ >> Q << ]',
    '[ >> Q << ]',
    '<< ] Q [ >>',
    '] [',
    '[ << ] >>',
    '- m',
    '. m',
    '1e5 m',
    '0Q',
    'BI /W 1 ID x EI',
    '(never ends',
    '<ab',
    '[ Q ]',
    ']',
    '{ }',
    '1 0 0 )',
  ])('refuses %j', (content) => {
    expect(() => check(content)).toThrow(
      expect.objectContaining({ code: 'SOURCE_UNSAFE_CONTENT' }),
    );
  });
});
