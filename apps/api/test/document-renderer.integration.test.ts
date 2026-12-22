/**
 * The real chain on the real image: template, renderer, PDF/A, and what is inside the file.
 * The conformance verdict comes from a separate veraPDF container, not from the renderer.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { FONT_DIRECTORY, MAX_ITEMS, readCoverage, transmittalV1 } from '@pm/doc-templates';
import {
  SAMPLE_THEME_AR,
  SAMPLE_THEME_EN,
  SAMPLE_TRANSMITTAL_AR,
  SAMPLE_TRANSMITTAL_EN,
} from '@pm/doc-templates/fixtures';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RenderedDocument } from '../src/platform/documents/renderer/index.js';
import { rendererFor, requestFor, sampleBundle } from './support/document-samples.js';
import { inspectPdf, type PdfPage, rightToLeftLines } from './support/pdf-inspect.js';
import { type RendererFixture, startRenderer } from './support/renderer.js';

/** veraPDF 1.30.4, used as a test tool only and never shipped (GPLv3+ or MPLv2+). */
const VERAPDF_IMAGE =
  'verapdf/cli@sha256:63368707c56282f201d51c04b6697e0f25ba80fae48a855955cecb31512f2d88';

const familiesOf = (pages: readonly PdfPage[]): Set<string> =>
  new Set(pages.flatMap((page) => page.fonts.map((font) => font.name.replace(/^[A-Z]{6}\+/, ''))));

/** A character of the Arabic Supplement block that only the fallback face can draw. */
function onlyInNoto(): string {
  const covered = (name: string, point: number): boolean =>
    readCoverage(readFileSync(new URL(name, FONT_DIRECTORY))).some(
      ([from, to]) => point >= from && point <= to,
    );
  for (let point = 0x0750; point <= 0x077f; point += 1) {
    if (
      covered('NotoSansArabic-Regular.ttf', point) &&
      !covered('Alexandria_400Regular.ttf', point)
    ) {
      return String.fromCodePoint(point);
    }
  }
  throw new Error('no character is unique to the fallback font');
}

let fixture: RendererFixture;
let validator: StartedTestContainer;
let english: RenderedDocument;
let arabic: RenderedDocument;
let arabicPage: PdfPage;

async function verdictOf(pdf: Uint8Array, name: string): Promise<string> {
  await validator.copyContentToContainer([
    { content: Buffer.from(pdf), target: `/tmp/${name}.pdf`, mode: 0o644 },
  ]);
  const result = await validator.exec([
    '/opt/verapdf/verapdf',
    '-f',
    '2u',
    '--format',
    'text',
    `/tmp/${name}.pdf`,
  ]);
  return result.output.trim().split(/\s+/)[0] ?? '';
}

/** Only what started is stopped, so a failed start reports its own error and leaks nothing. */
const cleanups: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  const started = await Promise.allSettled([
    // An arbitrary UID in group 0, as OpenShift's restricted profile assigns.
    startRenderer({ user: '1000680000:0' }).then((renderer) => {
      cleanups.push(() => renderer.stop());
      fixture = renderer;
    }),
    new GenericContainer(VERAPDF_IMAGE)
      .withEntrypoint(['sleep'])
      .withCommand(['600'])
      .start()
      .then((container) => {
        cleanups.push(() => container.stop());
        validator = container;
      }),
  ]);
  const failed = started.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
  const renderer = rendererFor(fixture);
  english = await renderer.render(requestFor(sampleBundle('en')));
  arabic = await renderer.render(requestFor(sampleBundle('ar')));
  const [page] = await inspectPdf(arabic.pdf);
  if (!page) throw new Error('the Arabic sample has no page');
  arabicPage = page;
}, 600_000);

afterAll(async () => {
  await Promise.all(cleanups.map((stop) => stop()));
});

describe('archival output', () => {
  it.each([
    ['en', () => english],
    ['ar', () => arabic],
  ])('is_pdfa_2u_in_%s_according_to_an_independent_validator', async (locale, document) => {
    await expect(verdictOf(document().pdf, locale)).resolves.toBe('PASS');
  });

  it('is_told_apart_from_an_unremediated_file_by_that_validator', async () => {
    const plain = await rendererFor(fixture).render(
      requestFor({ ...sampleBundle('en'), archivalProfile: 'plain' }),
    );
    await expect(verdictOf(plain.pdf, 'plain')).resolves.toBe('FAIL');
  });

  it('carries_the_title_and_the_jobs_date_and_not_the_renderers_clock', () => {
    const text = Buffer.from(english.pdf).toString('latin1');
    expect(text).toContain('D:20260317080000');
    expect(text).toContain('(MubinFlow)');
    expect(english.sha256).toBe(createHash('sha256').update(english.pdf).digest('hex'));
    expect(english.pageCount).toBe(1);
  });
});

describe('arabic and fonts', () => {
  it('embeds_only_the_two_typefaces_footer_included', async () => {
    for (const document of [english, arabic]) {
      const pages = await inspectPdf(document.pdf);
      expect(pages.flatMap((page) => page.fonts).filter((font) => !font.isEmbedded)).toEqual([]);
      // No fallback face and no font of the image: the samples need neither.
      for (const family of familiesOf(pages)) {
        expect(family).toMatch(/^(IBMPlexSans|Alexandria)(-(Regular|Bold))?$/);
      }
    }
    expect([...familiesOf([arabicPage])].join()).toContain('Alexandria');
  });

  it('draws_joined_letter_forms_and_the_lam_alef_ligature', () => {
    const raw = arabicPage.items.map((item) => item.text).join('');
    // Presentation forms (U+FE70 to U+FEFF) appear only when the text was shaped.
    expect(raw.match(/[\ufe70-\ufefc]/g)?.length ?? 0).toBeGreaterThan(100);
    expect(raw).toMatch(/[\ufef5-\ufefc]/);
  });

  it.each([
    'إشعار إرسال مستندات',
    'ميريديان للاستشارات الهندسية',
    'فالكون ريدج للمقاولات',
    'الغرض من الإصدار',
    'المهندس المقيم',
  ])('reads_right_to_left_as_%s', (phrase) => {
    expect(rightToLeftLines(arabicPage).some((found) => found.includes(phrase))).toBe(true);
  });

  it('keeps_identifiers_in_their_own_order_inside_the_arabic_page', () => {
    const text = arabicPage.items.map((item) => item.text).join('');
    expect(text).toContain('MEC-TR-000148');
    expect(text).toContain('HGR/MC/2025/007');
  });

  it('draws_a_document_number_left_to_right_in_its_cell', () => {
    const row = arabicPage.items.find((item) => item.text.includes('1-0101'));
    const drawn = arabicPage.items
      .filter((item) => Math.abs(item.y - (row?.y ?? 0)) < 1 && item.x > arabicPage.width / 2)
      .sort((a, b) => a.x - b.x)
      .map((item) => item.text)
      .join('');
    expect(drawn).toContain('HGR-FRC-SD-ST-P1-0101');
  });

  it('mirrors_the_layout', async () => {
    const [englishPage] = await inspectPdf(english.pdf);
    const at = (page: PdfPage | undefined): number =>
      page?.items.find((item) => item.text.includes('FRC'))?.x ?? Number.NaN;
    expect(at(englishPage)).toBeLessThan((englishPage?.width ?? 0) / 2);
    expect(at(arabicPage)).toBeGreaterThan(arabicPage.width / 2);
  });

  // Composing two marks into one glyph leaves it without a Unicode mapping: the marks drop out
  // of the text and the file is not PDF/A. Such pairs are in everyday names and words.
  it.each([
    ['Alexandria', '', 'Alexandria'],
    ['Noto', "*{font-family:'PM Fallback Arabic' !important}", 'NotoSansArabic'],
  ])('keeps_the_marks_on_a_shadda_in_%s', async (_name, css, font) => {
    const subject = 'محمَّد مُخَطَّطَات بُّ بِّ بًّ بٌّ بٍّ';
    const bundle = transmittalV1.compose({
      data: { ...SAMPLE_TRANSMITTAL_AR, subject },
      theme: SAMPLE_THEME_AR,
      locale: 'ar',
    });
    const indexHtml = bundle.indexHtml.replace('</style>', `${css}</style>`);
    // An archival render passes only when veraPDF calls the file PDF/A-2u.
    const { pdf } = await rendererFor(fixture).render(requestFor({ ...bundle, indexHtml }));
    const pages = await inspectPdf(pdf);
    const text = pages.flatMap((page) => page.items.map((item) => item.text)).join('');
    expect([...familiesOf(pages)].join()).toContain(font);
    // Fatha, damma, kasra, their three doubled forms and shadda.
    for (const mark of '\u064B\u064C\u064D\u064E\u064F\u0650\u0651') {
      expect(text.normalize('NFKC'), `U+${mark.codePointAt(0)?.toString(16)}`).toContain(mark);
    }
  });

  // A face needed by one run of text loads late. Printing before it arrives drops the text
  // silently, and only some of the time, so one successful render proves nothing.
  it('never_drops_text_that_needs_the_bundled_fallback_face', async () => {
    const character = onlyInNoto();
    const bundle = transmittalV1.compose({
      data: { ...SAMPLE_TRANSMITTAL_EN, subject: `Fallback ${character}` },
      theme: SAMPLE_THEME_EN,
      locale: 'en',
    });
    const renderer = rendererFor(fixture);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const pages = await inspectPdf((await renderer.render(requestFor(bundle))).pdf);
      const text = pages.flatMap((page) => page.items.map((item) => item.text)).join('');
      expect(text, `attempt ${attempt}`).toContain(character);
      // The subject is set in bold.
      expect(familiesOf(pages)).toContain('NotoSansArabic-Bold');
    }
  });

  it('draws_the_footer_with_the_page_count_and_the_document_reference', async () => {
    const text = (await inspectPdf(english.pdf))
      .flatMap((p) => p.items.map((i) => i.text))
      .join('');
    expect(text).toContain('HGR-C14 · MEC-TR-000148');
    expect(text).toContain('Page 1 of 1');
  });
});

describe('long and large input', () => {
  it('wraps_unbroken_text_inside_the_page', async () => {
    const long = 'W'.repeat(200);
    const bundle = transmittalV1.compose({
      data: {
        ...SAMPLE_TRANSMITTAL_EN,
        subject: long,
        to: { organisation: long.slice(0, 160) },
        items: [{ documentNumber: 'W'.repeat(60), title: long, revision: 'A', copies: 999 }],
      },
      theme: SAMPLE_THEME_EN,
      locale: 'en',
    });
    const pages = await inspectPdf((await rendererFor(fixture).render(requestFor(bundle))).pdf);
    for (const page of pages) {
      // Blank runs are spacing the PDF does not draw.
      for (const item of page.items.filter((run) => run.text.trim() !== '')) {
        expect(item.x + item.width).toBeLessThanOrEqual(page.width);
      }
    }
  });

  it('renders_the_largest_allowed_transmittal_and_repeats_the_table_head', async () => {
    const items = Array.from({ length: MAX_ITEMS }, (_, i) => ({
      documentNumber: `HGR-DOC-${String(i + 1).padStart(4, '0')}`,
      title: 'Reinforcement layout',
      revision: 'A',
      copies: 1,
    }));
    const bundle = transmittalV1.compose({
      data: { ...SAMPLE_TRANSMITTAL_EN, items },
      theme: SAMPLE_THEME_EN,
      locale: 'en',
    });
    const result = await rendererFor(fixture).render(requestFor(bundle));
    const pages = await inspectPdf(result.pdf);
    expect(result.pageCount).toBeGreaterThan(10);
    const listPages = pages.filter((page) => page.items.some((i) => i.text.startsWith('HGR-DOC-')));
    for (const page of listPages) {
      expect(page.items.some((item) => item.text === 'Document No.')).toBe(true);
    }
  });
});

describe('access to the render instance', () => {
  it('refuses_a_caller_without_credentials', async () => {
    const url = new URL('forms/chromium/convert/html', fixture.url);
    const response = await fetch(url, { method: 'POST', body: new FormData() });
    expect(response.status).toBe(401);
  });

  it('has_no_office_conversion_route', async () => {
    const credentials = Buffer.from(`${fixture.username}:${fixture.password}`).toString('base64');
    const response = await fetch(new URL('forms/libreoffice/convert', fixture.url), {
      method: 'POST',
      body: new FormData(),
      headers: { authorization: `Basic ${credentials}` },
    });
    expect(response.status).toBe(404);
  });
});
