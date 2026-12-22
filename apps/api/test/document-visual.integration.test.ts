/**
 * Visual golden pages (ADR-0017 D5): what each sample document looks like, pixel by pixel, on
 * the pinned renderer. To change one on purpose: `UPDATE_GOLDENS=1 pnpm exec vitest run
 * document-visual`, look at the new image, and say in the PR why it changed.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { type RenderBundle, reviewSheetV1, transmittalV1 } from '@pm/doc-templates';
import { SAMPLE_THEME_EN, SAMPLE_TRANSMITTAL_EN } from '@pm/doc-templates/fixtures';
import {
  SAMPLE_REVIEW_SHEET_AR,
  SAMPLE_REVIEW_SHEET_EN,
  SAMPLE_REVIEW_THEME_AR,
  SAMPLE_REVIEW_THEME_EN,
} from '@pm/doc-templates/fixtures/review-sheet';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rendererFor, requestFor, sampleBundle } from './support/document-samples.js';
import { type RendererFixture, startRenderer } from './support/renderer.js';

const GOLDENS = fileURLToPath(new URL('./goldens/documents/', import.meta.url));
const FAILURES = fileURLToPath(new URL('../coverage/document-diffs/', import.meta.url));
/** Anti-aliasing may differ by a few pixels between CPUs. A moved line is thousands. */
const MAX_DIFFERENT_PIXELS = 200;

let fixture: RendererFixture;

async function rasterise(pdf: Uint8Array): Promise<Buffer> {
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(pdf)]), 'document.pdf');
  form.set('dpi', '72');
  const credentials = Buffer.from(`${fixture.username}:${fixture.password}`).toString('base64');
  const response = await fetch(new URL('forms/pdf/render', fixture.url), {
    method: 'POST',
    body: form,
    headers: { authorization: `Basic ${credentials}` },
  });
  expect(response.status).toBe(200);
  return Buffer.from(await response.arrayBuffer());
}

beforeAll(async () => {
  fixture = await startRenderer();
}, 600_000);

afterAll(async () => {
  // Unset when the start failed; that error must stay the one reported.
  await (fixture as RendererFixture | undefined)?.stop();
});

describe('visual goldens', () => {
  // Forty characters with no place to break: the letterhead must keep its room.
  const longNumber = transmittalV1.compose({
    data: { ...SAMPLE_TRANSMITTAL_EN, transmittalNumber: `MEC${'0'.repeat(37)}` },
    theme: SAMPLE_THEME_EN,
    locale: 'en',
  });

  const reviewSheets = [
    { data: SAMPLE_REVIEW_SHEET_EN, theme: SAMPLE_REVIEW_THEME_EN, locale: 'en' },
    { data: SAMPLE_REVIEW_SHEET_AR, theme: SAMPLE_REVIEW_THEME_AR, locale: 'ar' },
  ] as const;

  const pages: (readonly [string, RenderBundle])[] = [
    ['transmittal-v1.en', sampleBundle('en')],
    ['transmittal-v1.ar', sampleBundle('ar')],
    ['transmittal-v1.en.long-number', longNumber],
    ...reviewSheets.map(
      (request) => [`review-sheet-v1.${request.locale}`, reviewSheetV1.compose(request)] as const,
    ),
  ];

  it.each(pages)(
    'keeps_the_page_of_%s',
    async (name, bundle) => {
      const { pdf } = await rendererFor(fixture).render(requestFor(bundle));
      // Decoded first: only a well-formed image is ever written to disk.
      const found = PNG.sync.read(await rasterise(pdf));
      const golden = `${GOLDENS}${name}.png`;
      if (process.env['UPDATE_GOLDENS'] === '1') {
        await mkdir(GOLDENS, { recursive: true });
        await writeFile(golden, PNG.sync.write(found));
      }
      const expected = PNG.sync.read(await readFile(golden));
      expect([found.width, found.height]).toEqual([expected.width, expected.height]);
      const diff = new PNG({ width: expected.width, height: expected.height });
      const different = pixelmatch(
        expected.data,
        found.data,
        diff.data,
        expected.width,
        expected.height,
        {
          threshold: 0.1,
        },
      );
      if (different > MAX_DIFFERENT_PIXELS) {
        await mkdir(FAILURES, { recursive: true });
        await writeFile(`${FAILURES}${name}.actual.png`, PNG.sync.write(found));
        await writeFile(`${FAILURES}${name}.diff.png`, PNG.sync.write(diff));
      }
      expect(different, `see ${FAILURES}`).toBeLessThanOrEqual(MAX_DIFFERENT_PIXELS);
    },
    // The render alone may take its 60 s deadline on a loaded runner, then the page is
    // rasterised. The test's limit must not be the shorter of the two.
    90_000,
  );
});
