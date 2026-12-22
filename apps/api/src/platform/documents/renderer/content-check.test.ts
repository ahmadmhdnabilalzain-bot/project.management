/** The comparison itself, on made-up PDF content. The real files are in the integration tests. */
import { type RenderBundle, transmittalV1 } from '@pm/doc-templates';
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
});

const content = (text: string, more: Partial<PdfContent> = {}): PdfContent => ({
  pageCount: 1,
  text,
  fonts: ['IBMPlexSans-Regular', 'Alexandria-Bold'],
  drawsMissingGlyph: false,
  ...more,
});

function defectsOf(bundle: RenderBundle, found: PdfContent): unknown {
  try {
    assertContentComplete(bundle, found, fonts);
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
