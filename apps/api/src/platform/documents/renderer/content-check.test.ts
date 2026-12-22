/** The comparison itself, on made-up PDF content. The real files are in the integration tests. */
import { footerText, type RenderBundle, transmittalV1 } from '@pm/doc-templates';
import { SAMPLE_THEME_AR, SAMPLE_TRANSMITTAL_AR } from '@pm/doc-templates/fixtures';
import { beforeAll, describe, expect, it } from 'vitest';
import { assertContentComplete } from './content-check.js';
import { DocumentContentError } from './errors.js';
import { type LoadedFonts, loadFonts } from './font-store.js';
import type { PdfContent } from './pdf-content.js';

let fonts: LoadedFonts;
beforeAll(async () => {
  fonts = await loadFonts();
});

const sample = transmittalV1.compose({
  data: SAMPLE_TRANSMITTAL_AR,
  theme: SAMPLE_THEME_AR,
  locale: 'ar',
});

const page = (html: string, textFields: Record<string, string> = {}): RenderBundle => ({
  ...sample,
  indexHtml: `<!doctype html><html><head><title>t</title></head><body>${html}</body></html>`,
  textFields,
  tableRowKeys: [],
});

/** Every page as a real one is: with the running footer in its bottom margin. */
const withFooters = (bundle: RenderBundle, found: PdfContent): PdfContent => ({
  ...found,
  pages: found.pages.map((runs, i) => [
    ...runs,
    { y: 23, text: footerText(bundle.footer, i + 1, found.pages.length) },
  ]),
});

const content = (text: string, more: Partial<PdfContent> = {}): PdfContent => ({
  pageCount: 1,
  pages: [[{ y: 500, text }]],
  fonts: ['IBMPlexSans-Regular', 'Alexandria-Bold'],
  drawsMissingGlyph: false,
  ...more,
});

function defectsOf(bundle: RenderBundle, found: PdfContent, { footers = true } = {}): unknown {
  try {
    assertContentComplete(bundle, footers ? withFooters(bundle, found) : found, fonts);
  } catch (error) {
    if (error instanceof DocumentContentError) return error.defects;
    throw error;
  }
  return [];
}

describe('text of the page', () => {
  it.each([
    ['contextual Arabic forms', '<p>لا</p><p>A</p>', 'ﻻ A'],
    ['capitals made by the stylesheet', '<p>From ع</p>', 'FROM ع'],
    ['brackets mirrored in a right-to-left run', '<p>ع 1)</p>', 'ع (1'],
    ['escaped characters', '<p>A &amp; B &lt;ع&gt;</p>', 'A & B <ع>'],
  ])('accepts_%s', (_name, html, text) => {
    expect(defectsOf(page(html), content(text))).toEqual([]);
  });

  it('names_the_field_and_code_point_of_text_that_is_gone', () => {
    const bundle = page('<p>ع A</p><p>Qz</p>', { 'data.subject': 'Qz' });
    expect(defectsOf(bundle, content('ع A Q'))).toEqual([
      { kind: 'text_lost', field: 'data.subject', codePoint: 'U+005A' },
    ]);
  });

  it('counts_occurrences_so_a_repeated_word_cannot_hide_a_lost_one', () => {
    expect(defectsOf(page('<p>ع A</p><p>A</p>'), content('ع A'))).toEqual([
      { kind: 'text_lost', codePoint: 'U+0041' },
    ]);
  });
});

describe('fonts of the page', () => {
  it('refuses_a_bundled_fallback_standing_in_for_a_face_that_did_not_load', () => {
    const found = content('ع A', { fonts: ['IBMPlexSans-Regular', 'NotoSansArabic-Bold'] });
    expect(defectsOf(page('<p>ع A</p>'), found)).toEqual([
      { kind: 'font_replaced', font: 'NotoSansArabic-Bold' },
    ]);
  });

  it('accepts_the_fallback_for_a_character_only_it_has', () => {
    const found = content('\u0750 A', { fonts: ['IBMPlexSans-Regular', 'NotoSansArabic-Bold'] });
    expect(defectsOf(page('<p>\u0750 A</p>'), found)).toEqual([]);
  });

  it('refuses_a_font_of_the_host_and_a_missing_glyph_box', () => {
    const found = content('A', {
      fonts: ['IBMPlexSans-Regular', 'ABCDEF+DejaVuSans'],
      drawsMissingGlyph: true,
    });
    expect(defectsOf(page('<p>A</p>'), found)).toEqual([
      { kind: 'font_replaced', font: 'ABCDEF+DejaVuSans' },
      { kind: 'glyph_missing' },
    ]);
  });
});

const onPages = (...pages: [y: number, text: string][][]): PdfContent =>
  content('', {
    pageCount: pages.length,
    pages: pages.map((runs) => runs.map(([y, text]) => ({ y, text }))),
  });

describe('text that the page furniture repeats', () => {
  it('does_not_let_the_footer_stand_in_for_lost_text', () => {
    const found = onPages([
      [500, 'ع'],
      [23, 'REF'],
    ]);
    expect(defectsOf(page('<p>ع REF</p>'), found)).toHaveLength(3);
  });

  const table = '<table><thead><tr><th>Ti</th><th>No</th></tr></thead></table><p>ع Ti</p>';

  it('does_not_let_a_repeated_table_header_stand_in_for_lost_text', () => {
    const found = onPages(
      [
        [700, 'Ti'],
        [700, 'No'],
        [500, 'ع'],
      ],
      [
        [788, 'Ti'],
        [788, 'No'],
      ],
    );
    expect(defectsOf(page(table), found)).toHaveLength(2);
  });

  it('accepts_the_header_on_every_page', () => {
    const found = onPages(
      [
        [700, 'Ti'],
        [700, 'No'],
        [500, 'ع Ti'],
      ],
      [
        [788, 'Ti'],
        [788, 'No'],
      ],
      [
        [788, 'Ti'],
        [788, 'No'],
      ],
    );
    expect(defectsOf(page(table), found)).toEqual([]);
  });
});

describe('letters the renderer draws in parts', () => {
  it.each([
    ['dotless j under a caron', '\u01F0', '\u0237\u030C'],
    ['dotless i under a mark', 'i\u030C', '\u0131\u030C'],
    ['a letter as base and mark', '\u1E96', 'h\u0331'],
  ])('accepts_%s', (_name, typed, drawn) => {
    const found = content(`ع ${drawn}`, { fonts: ['IBMPlexSans-Regular', 'Alexandria-Regular'] });
    expect(defectsOf(page(`<p>ع ${typed}</p>`), found)).toEqual([]);
  });
});

describe('what a message says about missing characters', () => {
  it('cannot_be_read_back_as_a_name', () => {
    // In field order, the code points of a name would spell it.
    const defects = Array.from('ZYXWVUTS').map((char) => ({
      kind: 'glyph_missing' as const,
      field: 'data.to.contactName',
      codePoint: `U+00${char.charCodeAt(0).toString(16).toUpperCase()}`,
    }));
    const error = new DocumentContentError('DOCGEN_GLYPH_MISSING', defects);
    expect(error.message).toContain(
      'glyph_missing data.to.contactName (8 characters: U+0053, U+0054, U+0055, U+0056, U+0057)',
    );
    expect(error.message).not.toContain('U+005A');
    expect(error.logSummary().missing).toEqual(['U+0053', 'U+0054', 'U+0055', 'U+0056', 'U+0057']);
  });
});

describe('the running footer and the table header', () => {
  const table =
    '<p>ع</p><table><thead><tr><th>Ti</th></tr></thead><tbody><tr><td>DOC-1</td></tr>' +
    '<tr><td>DOC-2</td></tr></tbody></table>';
  const rows = (bundle: RenderBundle): RenderBundle => ({
    ...bundle,
    tableRowKeys: ['DOC-1', 'DOC-2'],
  });

  it('are_required_on_every_page', () => {
    const footed: PdfContent = {
      ...content(''),
      pageCount: 2,
      pages: [
        [
          { y: 500, text: 'ع' },
          { y: 23, text: footerText(sample.footer, 1, 2) },
        ],
        [{ y: 500, text: 'ع' }],
      ],
    };
    expect(defectsOf(page('<p>ع ع</p>'), footed, { footers: false })).toEqual([
      { kind: 'text_lost', field: 'footer' },
    ]);
  });

  it('requires_the_header_on_each_page_that_has_rows', () => {
    const found = onPages(
      [
        [700, 'Ti'],
        [500, 'ع DOC-1'],
      ],
      [[700, 'DOC-2']],
    );
    expect(defectsOf(rows(page(table)), found)).toEqual([
      { kind: 'text_lost', field: 'tableHeader' },
    ]);
  });

  it('asks_for_no_header_where_a_number_is_only_quoted', () => {
    const found = onPages(
      [
        [700, 'Ti'],
        [500, 'ع DOC-1'],
        [400, 'DOC-2'],
      ],
      [[700, 'ع DOC-2']],
    );
    expect(defectsOf(rows(page(`${table}<p>ع DOC-2</p>`)), found)).toEqual([]);
  });

  it('expects_the_fonts_of_a_letter_drawn_as_base_and_mark', () => {
    const found = content('A h\u0331', { fonts: ['IBMPlexSans-Regular', 'Alexandria-Regular'] });
    expect(defectsOf(page('<p>A \u1E96</p>'), found)).toEqual([]);
  });
});
