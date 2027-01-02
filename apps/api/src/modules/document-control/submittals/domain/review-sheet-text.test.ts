import { describe, expect, it } from 'vitest';
import {
  actingName,
  dubaiDate,
  dubaiTime,
  sheetLine,
  sheetParagraph,
} from './review-sheet-text.js';

describe('text of a review sheet', () => {
  it('takes out the characters that only steer the layout, and keeps Arabic marks', () => {
    expect(sheetParagraph('‮abc⁨def⁩', 100)).toBe('abcdef');
    expect(sheetLine('مقاس‏ 12', 100)).toBe('مقاس‏ 12');
    expect(sheetLine('size‏ 12', 100)).toBe('size 12');
  });

  it('keeps the line breaks of a paragraph and makes a line one line', () => {
    expect(sheetParagraph('one\r\n\ttwo', 100)).toBe('one\n two');
    expect(sheetLine('one\n two\t three', 100)).toBe('one two three');
  });

  it('cuts at a whole character and says so', () => {
    expect(sheetLine('abcdef', 4)).toBe('abc…');
    expect(sheetLine('ab😀cd', 4)).toBe('ab…');
  });

  it('gives nothing for text that shows nothing', () => {
    expect(sheetLine('  ⁦⁩ ', 10)).toBeUndefined();
    expect(sheetParagraph(null, 10)).toBeUndefined();
  });

  it('dates an instant as the Emirates do', () => {
    expect(dubaiDate(new Date('2026-12-31T21:00:00Z'))).toBe('2027-01-01');
  });

  it('tells the time as the Emirates do', () => {
    expect(dubaiTime(new Date('2026-12-31T20:05:00Z'))).toBe('00:05');
  });
});

describe('the name of a delegate on a sheet', () => {
  // The left-to-right marks: without them a line that starts in Arabic reads right to left.
  const line = (first: string, second: string) => `\u200e${first}\u200e for ${second}`;

  it.each([
    ['two Latin names', 'Sara Nasser', 'Omar Haddad'],
    ['two Arabic names', 'أحمد علي', 'محمد حسن'],
    ['an Arabic delegate', 'أحمد علي', 'Omar Haddad'],
    ['an Arabic principal', 'Sara Nasser', 'محمد حسن'],
  ])('keeps the delegate first with %s', (_why, name, other) => {
    expect(actingName(name, other, 120)).toBe(line(name, other));
  });

  it('leaves no direction mark behind when the cut takes the last Arabic letter', () => {
    const name = `\u200f${'a'.repeat(118)}\u0623`;

    expect(actingName(name, 'Omar', 120)).not.toContain('\u200f');
  });

  it.each([
    ['both long', 'a'.repeat(120), 'b'.repeat(120)],
    ['the first long', 'a'.repeat(120), 'Omar'],
    ['the second long', 'Sara', 'b'.repeat(120)],
  ])('fits the limit and keeps both people with %s', (_why, name, other) => {
    const both = actingName(name, other, 120);

    // The marks count within the limit.
    expect(both.length).toBeLessThanOrEqual(120);
    expect(both).toMatch(new RegExp(`^\\u200e${name.slice(0, 4)}.* for ${other.slice(0, 4)}`));
  });
});
