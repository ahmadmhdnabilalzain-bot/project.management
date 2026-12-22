import { type DocumentLocale, type RenderBundle, transmittalV1 } from '@pm/doc-templates';
import {
  SAMPLE_THEME_AR,
  SAMPLE_THEME_EN,
  SAMPLE_TRANSMITTAL_AR,
  SAMPLE_TRANSMITTAL_EN,
} from '@pm/doc-templates/fixtures';
import {
  GotenbergRenderer,
  type PdfContentReader,
  readPdfContent,
  type RenderRequest,
} from '../../src/platform/documents/renderer/index.js';
import type { RendererFixture } from './renderer.js';

const SAMPLES = {
  en: { data: SAMPLE_TRANSMITTAL_EN, theme: SAMPLE_THEME_EN },
  ar: { data: SAMPLE_TRANSMITTAL_AR, theme: SAMPLE_THEME_AR },
};

export const sampleBundle = (locale: DocumentLocale): RenderBundle =>
  transmittalV1.compose({ ...SAMPLES[locale], locale });

export const requestFor = (bundle: RenderBundle): RenderRequest => ({
  bundle,
  createdAt: new Date('2026-03-17T08:00:00Z'),
  correlationId: 'integration',
});

export const rendererFor = (
  fixture: RendererFixture,
  readContent?: PdfContentReader,
): GotenbergRenderer =>
  new GotenbergRenderer({
    ...(readContent && { readContent }),
    baseUrl: fixture.url,
    username: fixture.username,
    password: fixture.password,
    logger: { info: () => undefined, warn: () => undefined },
  });

/**
 * For a test that draws with a font the check would refuse: the reader reports no fonts, and
 * the rest of the content check still applies.
 */
export const anyFont: PdfContentReader = async (pdf, limits) => ({
  ...(await readPdfContent(pdf, limits)),
  fonts: [],
});
