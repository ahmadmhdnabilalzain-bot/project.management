import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decisionComment } from './decision-comment.js';

describe('decisionComment', () => {
  it('trims the words and hashes exactly what is stored', () => {
    expect(decisionComment('  The grid is wrong. \n')).toEqual({
      text: 'The grid is wrong.',
      sha256: createHash('sha256').update('The grid is wrong.', 'utf8').digest('hex'),
    });
  });

  it.each(['   ', 'x'.repeat(4001), 'a\u0000b'])('refuses what cannot be stored', (raw) => {
    expect(() => decisionComment(raw)).toThrow(expect.objectContaining({ status: 400 }) as Error);
  });

  it.each([
    ['zero-width spaces', '\u200B\u200B'],
    ['a word joiner and a soft hyphen', '\u2060\u00AD'],
    ['direction marks only', '\u202B\u202C'],
    ['a Hangul filler', '\u3164'],
    ['a blank Braille pattern', '\u2800\u2800'],
    ['isolates around a space', '\u2067 \u2069'],
  ])('refuses a comment that shows nothing: %s', (_case, raw) => {
    expect(() => decisionComment(raw)).toThrow(expect.objectContaining({ status: 400 }) as Error);
  });

  it.each([
    ['a lone surrogate', 'Wrong \uD800 grid'],
    ['a left-to-right override', 'Wrong \u202D grid'],
    ['a right-to-left override', 'Wrong \u202E grid'],
    ['a control character', 'Wrong \u0007 grid'],
    ['a delete character', 'Wrong \u007F grid'],
  ])('refuses %s', (_case, raw) => {
    expect(() => decisionComment(raw)).toThrow(expect.objectContaining({ status: 400 }) as Error);
  });

  it('keeps Arabic with its marks, joiners and isolates, and emoji', () => {
    const arabic =
      '\u0644\u0627 \u064A\u064F\u0639\u062A\u0645\u062F\u200F: \u2067A-101\u2069 \u0645\u06CC\u200C\u062E\u0648\u0627\u0645 \u200D 👷‍♂️';

    expect(decisionComment(arabic).text).toBe(arabic.normalize('NFC'));
  });

  it('normalises to NFC and to one kind of line break, keeping tabs', () => {
    expect(decisionComment('Cafe\u0301\r\nsheet\t3\rend').text).toBe('Caf\u00E9\nsheet\t3\nend');
  });

  it('gives the same result for the text it stored', () => {
    const first = decisionComment('  Cafe\u0301 \r\n done ');

    expect(decisionComment(first.text)).toEqual(first);
  });
});
