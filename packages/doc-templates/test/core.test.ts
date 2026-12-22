import { projectReviewCodes, REVIEW_CODES } from '../src/core/review-codes.js';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BUNDLED_FONTS,
  createFormatters,
  findGlyphGaps,
  FONT_DIRECTORY,
  FONT_FAMILIES,
  readCoverage,
} from '../src/index.js';
import { cssString, footerText, pageFurnitureCss } from '../src/core/page-furniture.js';

const directory = fileURLToPath(FONT_DIRECTORY);
const coverage = BUNDLED_FONTS.map((font) =>
  readCoverage(readFileSync(`${directory}${font.name}`)),
);

describe('bundled fonts', () => {
  it.each(BUNDLED_FONTS)('pins_$name_by_hash', ({ name, sha256 }) => {
    const bytes = readFileSync(`${directory}${name}`);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha256);
  });

  it('ships_no_font_that_is_not_pinned', () => {
    const shipped = readdirSync(directory).filter((name) => name.endsWith('.ttf'));
    expect(shipped.sort()).toEqual(BUNDLED_FONTS.map((font) => font.name).sort());
  });

  it.each(FONT_FAMILIES)('ships_the_licence_of_$family_beside_it', ({ licence }) => {
    expect(readFileSync(`${directory}${licence}`, 'utf8')).toContain(
      'SIL OPEN FONT LICENSE Version 1.1',
    );
  });
});

describe('glyph coverage', () => {
  it('covers_english_and_arabic_text', () => {
    const fields = { a: 'Podium slab — 300 mm²', b: 'مخطط تسليح بلاطة الطابق، رقم ١٢' };
    expect(findGlyphGaps(fields, coverage)).toEqual([]);
  });

  it('names_the_field_that_has_an_uncovered_character_and_never_the_value', () => {
    expect(findGlyphGaps({ ok: 'slab', bad: 'site 工地工' }, coverage)).toEqual([
      { field: 'bad', codePoint: 0x5de5 },
      { field: 'bad', codePoint: 0x5730 },
    ]);
  });

  it('ignores_variation_selectors_which_draw_nothing', () => {
    expect(findGlyphGaps({ a: '\u2122\uFE0F \u845B\u{E0100}' }, coverage)).toEqual([
      { field: 'a', codePoint: 0x845b },
    ]);
  });

  it.each([
    ['precomposed', '\u01E7 \u01F5 \u1E21'],
    ['typed as letter and mark', 'g\u030C g\u0301 g\u0304'],
  ])('refuses_a_letter_that_cannot_be_archived_%s', (_name, text) => {
    expect(findGlyphGaps({ a: text }, coverage).map(({ codePoint }) => codePoint)).toEqual([
      0x1e7, 0x1f5, 0x1e21,
    ]);
  });

  it('refuses_a_file_that_is_not_a_font', () => {
    expect(() => readCoverage(new Uint8Array(64))).toThrow('cmap');
  });
});

/** A font file holding only a `cmap` with one subtable of the given format. */
function fontWith(format: number, segments: [number, number][]): Uint8Array {
  const view = new DataView(new ArrayBuffer(256));
  view.setUint16(4, 1); // one table
  view.setUint32(12, 0x636d6170); // 'cmap'
  view.setUint32(20, 28);
  view.setUint16(30, 1); // one subtable
  view.setUint32(36, 12);
  const table = 40;
  view.setUint16(table, format);
  view.setUint16(table + 6, segments.length * 2);
  segments.forEach(([first, last], i) => {
    view.setUint16(table + 14 + i * 2, last);
    view.setUint16(table + 16 + segments.length * 2 + i * 2, first);
  });
  return new Uint8Array(view.buffer);
}

describe('cmap formats', () => {
  it('reads_the_segments_of_a_format_4_table_without_its_terminator', () => {
    const font = fontWith(4, [
      [0x20, 0x7e],
      [0xffff, 0xffff],
    ]);
    expect(readCoverage(font)).toEqual([[0x20, 0x7e]]);
  });

  it('refuses_a_font_without_a_unicode_table', () => {
    expect(() => readCoverage(fontWith(6, []))).toThrow('format 4 or 12');
  });
});

describe('formatters', () => {
  it('uses_latin_digits_for_arabic_unless_asked', () => {
    expect(createFormatters('ar', 'latn').integer(1234)).toContain('1');
    expect(createFormatters('ar', 'arab').integer(12)).toBe('١٢');
  });

  it('prints_a_calendar_date_without_shifting_it', () => {
    expect(createFormatters('en', 'latn').date('2026-01-01')).toBe('01 Jan 2026');
  });

  it('formats_money_from_minor_units_exactly', () => {
    const format = createFormatters('en', 'latn');
    const money = (value: bigint, currency: string) => format.money(value, currency);
    expect(money(123_456_789n, 'AED')).toMatch(/1,234,567\.89/);
    expect(money(-5n, 'AED')).toMatch(/-.*0\.05/);
    // Beyond 2^53 a float would round the last digits.
    expect(money(900_719_925_474_099_312n, 'AED')).toContain('9,007,199,254,740,993.12');
    expect(money(1234n, 'KWD')).toContain('1.234');
    expect(money(1234n, 'JPY')).toContain('1,234');
  });
});

describe('css strings in the page footer', () => {
  it('cannot_be_ended_by_their_content', () => {
    const hostile = `"};</style><img src=x>\\\n`;
    const written = cssString(hostile);
    expect(written.slice(1, -1)).not.toMatch(/["<>{}\n]/);
    const decoded = written
      .slice(1, -1)
      .replace(/\\([0-9a-f]+) /g, (_, hex: string) =>
        String.fromCodePoint(Number.parseInt(hex, 16)),
      );
    expect(decoded).toBe(hostile);
  });

  it.each([
    ['en', 'latn', '@bottom-left', 'counter(page)'],
    ['ar', 'arab', '@bottom-right', 'counter(page, arabic-indic)'],
  ] as const)('places_the_footer_for_%s_with_%s_digits', (locale, digits, edge, counter) => {
    const css = pageFurnitureCss({
      locale,
      digits,
      reference: 'A-1',
      pageLabel: 'P',
      ofLabel: 'of',
    });
    expect(css).toContain(`${edge}{content:"A\\2d 1"`);
    expect(css).toContain(counter);
  });
});

describe('the footer of one page as it reads', () => {
  const footer = {
    locale: 'ar',
    reference: 'P1 · TR-1',
    pageLabel: 'صفحة',
    ofLabel: 'من',
  } as const;

  it.each([
    ['latn', 'P1 · TR-1 صفحة 2 من 13'],
    ['arab', 'P1 · TR-1 صفحة ٢ من ١٣'],
  ] as const)('counts_pages_in_%s_digits', (digits, text) => {
    expect(footerText({ ...footer, digits }, 2, 13)).toBe(text);
  });
});

describe('the labels of a project', () => {
  const codes = (labels: string[]) =>
    Object.fromEntries(REVIEW_CODES.map((code, i) => [code, { letter: `${i}`, label: labels[i] }]));

  it.each([
    [['A', 'B', 'C', 'D'], true],
    [['Approved', 'approved', 'C', 'D'], false],
    [['A', 'B', 'Same', 'Same'], false],
  ])('must_differ_%j', (labels, accepted) => {
    expect(projectReviewCodes.safeParse(codes(labels)).success).toBe(accepted);
  });
});
