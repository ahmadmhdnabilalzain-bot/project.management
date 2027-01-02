/** The text of one scanned page: drawn as a picture, then read. */
import { join } from 'node:path';
import { withFolder } from '../overlay/workspace.js';
import type { RecogniseErrorCode, RenderLimits } from './protocol.js';
import { recognisedText } from './recognised-text.js';
import { runRenderer } from './renderer.js';
import { readPicture, type TesseractOptions } from './tesseract.js';

export const DEFAULT_RENDER_LIMITS: RenderLimits = {
  timeoutMs: 30_000,
  maxMemoryBytes: 768 * 1024 * 1024,
  // Measured on printed pages of 9 to 24 points: every word was read at 200, fewer at 300.
  dpi: 200,
  maxPixels: 12_000_000,
};

export const DEFAULT_TESSERACT_LIMITS = {
  timeoutMs: 60_000,
  maxAddressBytes: 1024 * 1024 * 1024,
  maxOutputBytes: 1024 * 1024,
};

export class RecogniseError extends Error {
  override readonly name = 'RecogniseError';

  constructor(readonly code: RecogniseErrorCode) {
    super(`The page was not read: ${code}.`);
  }
}

export type PageRecognizer = (
  source: Uint8Array,
  pageNo: number,
  signal?: AbortSignal,
) => Promise<string>;

export interface PageRecognizerOptions {
  readonly tesseractPath: string;
  readonly render?: RenderLimits;
  readonly tesseract?: Omit<TesseractOptions, 'tesseractPath' | 'dpi'>;
  /** The built entry by default. */
  readonly entry?: URL;
}

export function createPageRecognizer({
  tesseractPath,
  render = DEFAULT_RENDER_LIMITS,
  tesseract = DEFAULT_TESSERACT_LIMITS,
  entry = new URL('./render-child.js', import.meta.url),
}: PageRecognizerOptions): PageRecognizer {
  return (source, pageNo, caller) =>
    withFolder(async (folder) => {
      const within = (ms: number) => {
        const deadline = AbortSignal.timeout(ms);
        return {
          deadline,
          stop: caller === undefined ? deadline : AbortSignal.any([caller, deadline]),
        };
      };
      // A caller that gave up starts nothing more, and is told so rather than given a code.
      const ended = (code: RecogniseErrorCode, deadline: AbortSignal): never => {
        caller?.throwIfAborted();
        throw new RecogniseError(deadline.aborted ? 'TIME_LIMIT' : code);
      };
      caller?.throwIfAborted();
      const picture = join(folder, 'page.png');
      const drawing = within(render.timeoutMs);
      const refused = await runRenderer(
        { ...render, source, pageNo, target: picture },
        entry,
        drawing.stop,
      );
      if (refused !== null) ended(refused, drawing.deadline);
      const reading = within(tesseract.timeoutMs);
      const read = await readPicture(
        folder,
        picture,
        { ...tesseract, dpi: render.dpi, tesseractPath },
        reading.stop,
      );
      if ('code' in read) return ended(read.code, reading.deadline);
      return recognisedText(read.text);
    });
}
