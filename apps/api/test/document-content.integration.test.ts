/** Against the real renderer: a document that would lose text is refused, never returned. */
import { type DocumentLocale, type RenderBundle, transmittalV1 } from '@pm/doc-templates';
import {
  SAMPLE_THEME_AR,
  SAMPLE_THEME_EN,
  SAMPLE_TRANSMITTAL_AR,
  SAMPLE_TRANSMITTAL_EN,
} from '@pm/doc-templates/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DocumentContentError } from '../src/platform/documents/renderer/index.js';
import { rendererFor, requestFor, sampleBundle } from './support/document-samples.js';
import { inspectPdf } from './support/pdf-inspect.js';
import { type RendererFixture, startRenderer } from './support/renderer.js';

let fixture: RendererFixture;

beforeAll(async () => {
  fixture = await startRenderer();
}, 600_000);

afterAll(async () => {
  await fixture.stop();
});

async function refusalOf(bundle: RenderBundle): Promise<DocumentContentError> {
  const error: unknown = await rendererFor(fixture)
    .render(requestFor(bundle))
    .then(
      () => undefined,
      (reason: unknown) => reason,
    );
  expect(error).toBeInstanceOf(DocumentContentError);
  return error as DocumentContentError;
}

const withSubject = (locale: DocumentLocale, subject: string): RenderBundle =>
  transmittalV1.compose(
    locale === 'ar'
      ? { data: { ...SAMPLE_TRANSMITTAL_AR, subject }, theme: SAMPLE_THEME_AR, locale }
      : { data: { ...SAMPLE_TRANSMITTAL_EN, subject }, theme: SAMPLE_THEME_EN, locale },
  );

/** Adds to the finished page, past the checks on its input fields. */
const patched = (bundle: RenderBundle, css: string, body = ''): RenderBundle => ({
  ...bundle,
  indexHtml: bundle.indexHtml
    .replace('</style>', `${css}</style>`)
    .replace('</body>', `${body}</body>`),
});

describe('a character that no bundled font has', () => {
  it.each([
    ['en', 'Slab 中 pour', 'U+4E2D'],
    ['ar', 'صب البلاطة 中', 'U+4E2D'],
    // The dirham sign: none of the bundled fonts has it yet.
    ['ar', 'القيمة 500 \u{20C3} فقط', 'U+20C3'],
  ] as const)('fails_the_%s_document_naming_field_and_code_point', async (locale, text, code) => {
    const error = await refusalOf(withSubject(locale, text));
    expect(error).toMatchObject({
      code: 'DOCGEN_GLYPH_MISSING',
      defects: [{ kind: 'glyph_missing', field: 'data.subject', codePoint: code }],
    });
    expect(error.message).not.toMatch(/Slab|البلاطة|القيمة/);
  });
});

describe('a finished file that does not hold the page', () => {
  it('is_refused_when_a_bundled_font_is_blocked', async () => {
    const bundle = sampleBundle('ar');
    // The faces of the Arabic family point at bytes that are not a font.
    const indexHtml = bundle.indexHtml.replace(
      /url\([^)]*Alexandria[^)]*\)/g,
      'url(data:font/ttf;base64,AAAA)',
    );
    expect(indexHtml).not.toBe(bundle.indexHtml);
    const error = await refusalOf({ ...bundle, indexHtml });
    expect(error.code).toBe('DOCGEN_CONTENT_LOST');
    expect(error.defects).toContainEqual({
      kind: 'font_replaced',
      font: expect.stringContaining('NotoSansArabic') as string,
    });
  });

  it('is_refused_when_text_of_the_page_is_not_printed', async () => {
    const bundle = withSubject('en', 'Quartz');
    const error = await refusalOf(patched(bundle, '', '<p style="display:none">Zz</p>'));
    expect(error.defects).toContainEqual(
      expect.objectContaining({ kind: 'text_lost', codePoint: 'U+005A' }),
    );
  });

  it('is_refused_when_a_page_draws_a_missing_glyph_box', async () => {
    // A private-use character has no glyph anywhere, and no text comparison counts it.
    // PDF/A conversion refuses such a box by itself; the plain profile has no converter.
    const bundle = { ...sampleBundle('en'), archivalProfile: 'plain' as const };
    const error = await refusalOf(patched(bundle, '', '<p>\u{E000}</p>'));
    expect(error.defects).toContainEqual({ kind: 'glyph_missing' });
  });
});

/** 150 rows: several pages, so the footer and the table header repeat. */
const longTransmittal = (locale: DocumentLocale): RenderBundle => {
  const sample = locale === 'ar' ? SAMPLE_TRANSMITTAL_AR : SAMPLE_TRANSMITTAL_EN;
  const [first] = sample.items;
  if (!first) throw new Error('The sample transmittal has no row');
  const items = Array.from({ length: 150 }, (_, i) => ({
    ...first,
    documentNumber: `HGR-DOC-${i + 1}`,
    ...(i === 70 && { title: 'Site plan details' }),
  }));
  const theme = locale === 'ar' ? SAMPLE_THEME_AR : SAMPLE_THEME_EN;
  return transmittalV1.compose({ data: { ...sample, items }, theme, locale });
};

const hidden = (bundle: RenderBundle, text: string): RenderBundle => {
  const indexHtml = bundle.indexHtml.replace(
    text,
    `<span style="visibility:hidden">${text}</span>`,
  );
  expect(indexHtml).not.toBe(bundle.indexHtml);
  return { ...bundle, indexHtml };
};

describe('a document whose footer and table header repeat', () => {
  it.each(['en', 'ar'] as const)('is_accepted_when_it_holds_all_of_the_%s_page', async (locale) => {
    const { pageCount } = await rendererFor(fixture).render(requestFor(longTransmittal(locale)));
    expect(pageCount).toBeGreaterThan(3);
  });

  it('is_refused_when_one_cell_of_many_rows_is_not_printed', async () => {
    const error = await refusalOf(hidden(longTransmittal('en'), 'Site plan details'));
    expect(error.code).toBe('DOCGEN_CONTENT_LOST');
  });

  it('is_refused_when_the_number_in_the_masthead_is_not_printed', async () => {
    const bundle = longTransmittal('en');
    const error = await refusalOf(patched(bundle, '.identity .number bdi{visibility:hidden}'));
    expect(error.code).toBe('DOCGEN_CONTENT_LOST');
  });
});

describe('letters and selectors that people type', () => {
  it.each(['\u01F0', '\u1E96', '\u2122\uFE0F'])('prints_%s', async (typed) => {
    await expect(
      rendererFor(fixture).render(requestFor(withSubject('en', `Slab ${typed} pour`))),
    ).resolves.toBeDefined();
  });

  it.each(['\u01E7', 'g\u030C', '\u01F5', '\u1E21'])(
    'refuses_%s_naming_the_field',
    async (typed) => {
      const error = await refusalOf(withSubject('en', `Slab ${typed} pour`));
      expect(error).toMatchObject({
        code: 'DOCGEN_GLYPH_MISSING',
        defects: [{ kind: 'glyph_missing', field: 'data.subject' }],
      });
    },
  );
});

const BOTH_LOCALES = ['en', 'ar'] as const;

describe('the running footer and the table header of the real file', () => {
  it.each(BOTH_LOCALES)('are_refused_when_the_%s_footer_is_not_printed', async (locale) => {
    const css = '@page{@bottom-left{content:none}@bottom-right{content:none}}';
    const error = await refusalOf(patched(longTransmittal(locale), css));
    expect(error.defects).toContainEqual({ kind: 'text_lost', field: 'footer' });
  });

  it.each(BOTH_LOCALES)('are_refused_when_the_%s_header_does_not_repeat', async (locale) => {
    const error = await refusalOf(
      patched(longTransmittal(locale), 'thead{display:table-row-group}'),
    );
    expect(error.defects).toContainEqual({ kind: 'text_lost', field: 'tableHeader' });
  });

  it('keeps_a_three_digit_row_number_whole', async () => {
    const { pdf } = await rendererFor(fixture).render(requestFor(longTransmittal('en')));
    const words = (await inspectPdf(pdf)).flatMap((sheet) => sheet.items.map((item) => item.text));
    expect(words).toContain('149');
  });
});
