/**
 * The review sheet on the pinned renderer: it passes the content check, a long comment list
 * keeps its header and footer on every page, and the page estimate never falls short.
 */
import { type DocumentLocale, type RenderBundle, reviewSheetV1 } from '@pm/doc-templates';
import {
  SAMPLE_REVIEW_SHEET_AR,
  SAMPLE_REVIEW_SHEET_EN,
  SAMPLE_REVIEW_THEME_AR,
  SAMPLE_REVIEW_THEME_EN,
} from '@pm/doc-templates/fixtures/review-sheet';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readPdfContent } from '../src/platform/documents/renderer/index.js';
import { rendererFor, requestFor } from './support/document-samples.js';
import { type RendererFixture, startRenderer } from './support/renderer.js';

const SAMPLES = {
  en: { data: SAMPLE_REVIEW_SHEET_EN, theme: SAMPLE_REVIEW_THEME_EN },
  ar: { data: SAMPLE_REVIEW_SHEET_AR, theme: SAMPLE_REVIEW_THEME_AR },
};
const SENTENCE = {
  en: 'Provide ceiling void clearance and power details. ',
  ar: 'يرجى تقديم تفاصيل الفراغ فوق السقف وتغذية الطاقة. ',
};

/** The printed pages of a bundle, each as one string. */
async function pagesOf(bundle: RenderBundle): Promise<string[]> {
  // `render` refuses a PDF that lost text, a footer, a table header or a glyph.
  const { pdf } = await rendererFor(fixture).render(requestFor(bundle));
  const { pages } = await readPdfContent(pdf, {
    maxPages: 50,
    signal: AbortSignal.timeout(20_000),
  });
  return pages.map((runs) => runs.map((run) => run.text).join(''));
}

const sheet = (locale: DocumentLocale, comments: number): RenderBundle =>
  reviewSheetV1.compose({
    ...SAMPLES[locale],
    data: {
      ...SAMPLES[locale].data,
      review: {
        ...SAMPLES[locale].data.review,
        outcome: comments === 0 ? 'approved' : 'approved_with_comments',
      },
      comments: Array.from({ length: comments }, (_, i) => ({
        text: SENTENCE[locale].repeat(1 + (i % 4)),
        requiresAction: i % 3 !== 0,
        ...(i % 5 === 0 && { reference: 'ARC-RCP-210 D' }),
      })),
    },
    locale,
  });

let fixture: RendererFixture;

beforeAll(async () => {
  fixture = await startRenderer();
}, 600_000);

afterAll(async () => {
  // Unset when the start failed; that error must stay the one reported.
  await (fixture as RendererFixture | undefined)?.stop();
});

describe('the review sheet', () => {
  it.each([
    ['en', 0],
    ['ar', 0],
    ['en', 60],
    ['ar', 60],
  ] as const)(
    'renders_complete_in_%s_with_%i_comments',
    async (locale, comments) => {
      const bundle = sheet(locale, comments);
      const pageCount = (await pagesOf(bundle)).length;
      expect(pageCount).toBeGreaterThanOrEqual(comments === 0 ? 1 : 3);
      expect(bundle.estimatedPages).toBeGreaterThanOrEqual(pageCount);
      expect(bundle.estimatedPages).toBeLessThanOrEqual(pageCount + 2);
    },
    90_000,
  );
});

/** Where the signature box used to fall alone on the last page. */
const BOUNDARIES: Readonly<Record<DocumentLocale, readonly number[]>> = {
  en: [3, 4, 5, 6, 7, 8, 9, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32],
  ar: [2, 3, 4, 5, 6, 7, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32],
};

const short = (locale: DocumentLocale, count: number): RenderBundle =>
  reviewSheetV1.compose({
    ...SAMPLES[locale],
    data: {
      ...SAMPLES[locale].data,
      comments: Array.from({ length: count }, () => ({
        text: SENTENCE[locale],
        requiresAction: true,
      })),
    },
    locale,
  });

describe('the closing block', () => {
  it.each(['en', 'ar'] as const)(
    'never_stands_without_the_last_comment_in_%s',
    async (locale) => {
      const alone: number[] = [];
      for (const count of BOUNDARIES[locale]) {
        const last = (await pagesOf(short(locale, count))).at(-1) ?? '';
        if (!last.includes(`C-${String(count).padStart(3, '0')}`)) alone.push(count);
      }
      expect(alone).toEqual([]);
    },
    600_000,
  );
});

describe('the page estimate', () => {
  const documents = Array.from({ length: 20 }, (_, i) => ({
    number: `SVS-CCTV-DS-${String(i + 1).padStart(3, '0')}`,
    title: 'Camera, recorder and network switch datasheets with compliance statement '.repeat(3),
    revision: '1',
  }));

  it.each([
    ['20_long_document_titles', 'en', { documents }],
    [
      '45_arabic_comments',
      'ar',
      {
        comments: Array.from({ length: 45 }, () => ({
          text: SENTENCE.ar.repeat(2),
          requiresAction: true,
        })),
      },
    ],
  ] as const)(
    'holds_with_%s',
    async (_name, locale, override) => {
      const data = { ...SAMPLES[locale].data, ...override };
      const bundle = reviewSheetV1.compose({ ...SAMPLES[locale], data, locale });
      const pageCount = (await pagesOf(bundle)).length;
      expect(bundle.estimatedPages).toBeGreaterThanOrEqual(pageCount);
      expect(bundle.estimatedPages).toBeLessThanOrEqual(pageCount + 2);
    },
    90_000,
  );
});
