import { describe, expect, it } from 'vitest';
import { typedNumber, typedTitle } from './typed-text.js';

const number = typedNumber(60);
const title = typedTitle(200);

describe('a typed document number', () => {
  it('is composed, trimmed and single-spaced', () => {
    expect(number.parse('  Cafe\u0301   7  ')).toBe('Caf\u00e9 7');
  });

  it.each([
    ['a NUL', '\u0000'],
    ['a line break', '\n'],
    ['a zero-width non-joiner', '\u200c'],
    ['a direction mark', '\u200f'],
    ['a no-break space', '\u00a0'],
    ['a braille blank', '\u2800'],
    ['a Hangul filler', '\u3164'],
    ['an unassigned character', '\u0378'],
  ])('holds no %s', (_name, hidden) => {
    expect(number.safeParse(`A${hidden}B`).success).toBe(false);
  });
});

describe('a typed title', () => {
  it('keeps Arabic with its joiners and direction marks', () => {
    const arabic = '\u0645\u06cc\u200c\u0634\u0648\u062f \u200fLot 2';
    expect(title.parse(arabic)).toBe(arabic);
  });

  it.each([
    ['a zero-width non-joiner', '\u200c'],
    ['a left-to-right mark', '\u200e'],
    ['a right-to-left mark', '\u200f'],
    ['an Arabic letter mark', '\u061c'],
  ])('keeps %s', (_name, mark) => {
    const typed = `\u0645${mark}\u062a`;
    expect(title.parse(typed)).toBe(typed);
  });

  // Unicode counts these as format characters, but each one is drawn.
  it.each([
    ['the number sign', '\u0600'],
    ['the year sign', '\u0601'],
    ['the footnote marker', '\u0602'],
    ['the page sign', '\u0603'],
    ['the samvat sign', '\u0604'],
    ['the number mark above', '\u0605'],
    ['the end of ayah', '\u06dd'],
    ['the pound mark above', '\u0890'],
    ['the piastre mark above', '\u0891'],
    ['the disputed end of ayah', '\u08e2'],
  ])('keeps %s', (_name, sign) => {
    expect(title.parse(`رقم ${sign}١٢`)).toBe(`رقم ${sign}١٢`);
  });

  it('refuses a title of marks only, which shows nothing', () => {
    expect(title.safeParse('\u200f\u200c').success).toBe(false);
  });

  it.each([
    ['a left-to-right embedding', '\u202a'],
    ['a right-to-left embedding', '\u202b'],
    ['a pop of direction', '\u202c'],
    ['a left-to-right override', '\u202d'],
    ['a left-to-right isolate', '\u2066'],
    ['a first-strong isolate', '\u2068'],
    ['a pop of isolate', '\u2069'],
    ['a soft hyphen', '\u00ad'],
    ['an invisible times sign', '\u2062'],
    ['a deprecated format character', '\u206a'],
    ['a tag character', '\u{e0041}'],
    ['a NUL', '\u0000'],
    ['a tab', '\t'],
    ['a line break', '\n'],
    ['a line separator', '\u2028'],
    ['a zero-width space', '\u200b'],
    ['a zero-width joiner', '\u200d'],
    ['a direction override', '\u202e'],
    ['a direction isolate', '\u2067'],
  ])('holds no %s', (_name, hidden) => {
    expect(title.safeParse(`A${hidden}B`).success).toBe(false);
  });
});
