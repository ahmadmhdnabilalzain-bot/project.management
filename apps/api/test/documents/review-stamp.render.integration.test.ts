/** Every text of the review stamp at its longest still fits the strip under the sheet. */
import { reviewStampV1 } from '@pm/doc-templates';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rendererFor, requestFor } from '../support/document-samples.js';
import { startRenderer, type RendererFixture } from '../support/renderer.js';

const long = (word: string, length: number): string =>
  `${word} `.repeat(40).slice(0, length).trim();

let renderer: RendererFixture;

beforeAll(async () => {
  renderer = await startRenderer();
}, 600_000);

afterAll(async () => {
  await renderer.stop();
});

describe('the review stamp at its longest', () => {
  it.each(
    [
      { locale: 'en' as const, word: 'ENGINEERING CONSULTANCY', width: 595, height: 842 },
      { locale: 'en' as const, word: 'Engineering Consultancy', width: 2384, height: 1684 },
      { locale: 'ar' as const, word: 'الاستشارات الهندسية', width: 595, height: 842 },
    ].flatMap((sheet) => [
      { ...sheet, outcome: 'approved_with_comments' as const },
      // A return prints the date to send it again, a line more.
      { ...sheet, outcome: 'revise_and_resubmit' as const },
    ]),
  )(
    'loses no text ($locale, $word, $width wide, $outcome)',
    async ({ locale, word, width, height, outcome }) => {
      const bundle = reviewStampV1.compose({
        locale,
        theme: { organisation: 'Host' },
        data: {
          page: { widthPt: width, heightPt: height },
          outcome,
          resubmitBy: '2026-09-30',
          organisation: long(word, 160),
          reviewerName: long(word, 120),
          reviewerPosition: long(word, 120),
          reviewedOn: '2026-12-23',
          reviewedAt: '14:05',
          reference: 'W'.repeat(160),
          revision: 'WWWWWWWWWWWW',
          sourceSha256: 'f'.repeat(64),
          signature: {
            signerName: long(word, 120),
            signerPosition: long(word, 120),
            signedOn: '2026-09-30',
            signedAt: '23:59',
            reference: 'ffffffffffff',
          },
          chain: { complete: false, awaiting: long(word, 160) },
        },
      });

      // The renderer refuses a file that lost any character of the page.
      const { pageCount } = await rendererFor(renderer).render(requestFor(bundle));

      expect(pageCount).toBe(1);
    },
  );
});
