/**
 * Whether the installed program really reads Arabic: a newer release can leave whole lines out
 * without an error, so a listed language is not enough.
 */
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { confinementProblem } from '../../process/confine.js';
import { withFolder } from '../overlay/workspace.js';
import { recognisedText } from './recognised-text.js';
import { DEFAULT_RENDER_LIMITS, DEFAULT_TESSERACT_LIMITS } from './recognizer.js';
import { readPicture } from './tesseract.js';

/** Shipped beside the code: one printed line of two Arabic words. */
const PICTURE = fileURLToPath(new URL('../../../../ocr-check/arabic.png', import.meta.url));
const EXPECTED = 'الحجر الطبيعي';

/**
 * `null` when the known words come out; otherwise why not, in words for the log. Where nothing can
 * be confined no file is read at all, which is reported elsewhere, so nothing is said here.
 */
export async function arabicReadingProblem(
  tesseractPath: string,
  probeConfinement: () => Promise<string | null> = confinementProblem,
): Promise<string | null> {
  if ((await probeConfinement()) !== null) return null;
  return withFolder(async (folder) => {
    const picture = join(folder, 'page.png');
    await copyFile(PICTURE, picture);
    const read = await readPicture(
      folder,
      picture,
      { ...DEFAULT_TESSERACT_LIMITS, tesseractPath, dpi: DEFAULT_RENDER_LIMITS.dpi },
      AbortSignal.timeout(DEFAULT_TESSERACT_LIMITS.timeoutMs),
    );
    if ('text' in read && recognisedText(read.text).includes(EXPECTED)) return null;
    const why = 'text' in read ? 'the Arabic words did not come out' : `it ended with ${read.code}`;
    return (
      `Scans are not read: ${tesseractPath} does not read Arabic on this server (${why}). ` +
      'Install the Tesseract release line that the API image ships, then restart the worker.'
    );
  });
}
