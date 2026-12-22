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

const sheet = (locale: DocumentLocale, comments: number): RenderBundle =>
  reviewSheetV1.compose({
    ...SAMPLES[locale],
    data: {
      ...SAMPLES[locale].data,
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
      // `render` refuses a PDF that lost text, a footer, a table header or a glyph.
      const { pdf } = await rendererFor(fixture).render(requestFor(bundle));
      const { pageCount } = await readPdfContent(pdf, {
        maxPages: 50,
        signal: AbortSignal.timeout(20_000),
      });
      expect(pageCount).toBeGreaterThanOrEqual(comments === 0 ? 1 : 3);
      expect(bundle.estimatedPages).toBeGreaterThanOrEqual(pageCount);
      expect(bundle.estimatedPages).toBeLessThanOrEqual(pageCount + 2);
    },
    90_000,
  );
});
