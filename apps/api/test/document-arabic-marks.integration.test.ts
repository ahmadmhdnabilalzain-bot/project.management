/** Against the real renderer: Arabic vowel marks stay in the text of an archival file. */
import { transmittalV1 } from '@pm/doc-templates';
import { SAMPLE_THEME_AR, SAMPLE_TRANSMITTAL_AR } from '@pm/doc-templates/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { anyFont, rendererFor, requestFor } from './support/document-samples.js';
import { inspectPdf } from './support/pdf-inspect.js';
import { type RendererFixture, startRenderer } from './support/renderer.js';

let fixture: RendererFixture;

beforeAll(async () => {
  fixture = await startRenderer();
}, 600_000);

afterAll(async () => {
  // Unset when the start failed; that error must stay the one reported.
  await (fixture as RendererFixture | undefined)?.stop();
});

// The footer must move too: a face that no body text uses is not loaded, and Chromium then
// drops the footer in silence.
const NOTO = "font-family:'PM Fallback Arabic','PM Latin'";
const NOTO_EVERYWHERE = `*{${NOTO} !important}@page{@bottom-left{${NOTO}}@bottom-right{${NOTO}}}`;

const familiesOf = (pages: Awaited<ReturnType<typeof inspectPdf>>): string[] =>
  pages.flatMap((page) => page.fonts.map((font) => font.name));

describe('arabic vowel marks', () => {
  // Composing two marks into one glyph leaves it without a Unicode mapping: the marks drop out
  // of the text and the file is not PDF/A. Such pairs are in everyday names and words.
  it.each([
    ['Alexandria', '', 'Alexandria'],
    ['Noto', NOTO_EVERYWHERE, 'NotoSansArabic'],
  ])('keeps_the_marks_on_a_shadda_in_%s', async (_name, css, font) => {
    const subject = 'محمَّد مُخَطَّطَات بُّ بِّ بًّ بٌّ بٍّ';
    const bundle = transmittalV1.compose({
      data: { ...SAMPLE_TRANSMITTAL_AR, subject },
      theme: SAMPLE_THEME_AR,
      locale: 'ar',
    });
    const indexHtml = bundle.indexHtml.replace('</style>', `${css}</style>`);
    // An archival render passes only when veraPDF calls the file PDF/A-2u.
    const { pdf } = await rendererFor(fixture, css ? anyFont : undefined).render(
      requestFor({ ...bundle, indexHtml }),
    );
    const pages = await inspectPdf(pdf);
    const text = pages.flatMap((page) => page.items.map((item) => item.text)).join('');
    expect([...familiesOf(pages)].join()).toContain(font);
    // Fatha, damma, kasra, their three doubled forms and shadda.
    for (const mark of '\u064B\u064C\u064D\u064E\u064F\u0650\u0651') {
      expect(text.normalize('NFKC'), `U+${mark.codePointAt(0)?.toString(16)}`).toContain(mark);
    }
  });

  it.each([
    ['Alexandria', '', 'Alexandria'],
    ['Noto', NOTO_EVERYWHERE, 'NotoSansArabic'],
  ])('keeps_marks_on_lam_and_heh_in_both_weights_in_%s', async (_name, css, font) => {
    const words = 'اللَّهِ اللّٰه الإِلَّا';
    // The subject is set in bold, an item title in the regular weight.
    const bundle = transmittalV1.compose({
      data: {
        ...SAMPLE_TRANSMITTAL_AR,
        subject: words,
        items: [{ documentNumber: 'DOC-1', title: words, revision: 'A', copies: 1 }],
      },
      theme: SAMPLE_THEME_AR,
      locale: 'ar',
    });
    const indexHtml = bundle.indexHtml.replace('</style>', `${css}</style>`);
    const { pdf } = await rendererFor(fixture, css ? anyFont : undefined).render(
      requestFor({ ...bundle, indexHtml }),
    );
    const pages = await inspectPdf(pdf);
    const text = pages.flatMap((page) => page.items.map((item) => item.text)).join('');
    expect([...familiesOf(pages)].join()).toMatch(new RegExp(`${font}[^,]*Bold`));
    const count = (value: string, mark: string): number =>
      value.normalize('NFKC').split(mark).length - 1;
    // Fatha, kasra, shadda and the superscript alef, each as often as both fields hold it.
    for (const mark of '\u064E\u0650\u0651\u0670') {
      expect(count(text, mark), `U+${mark.codePointAt(0)?.toString(16)}`).toBeGreaterThanOrEqual(
        2 * count(words, mark),
      );
    }
  });
});
