import type { Plugin } from 'vite';
import { MAX_IMAGE_PIXELS } from '../src/features/document-control/sheet-geometry';

/** The viewer's worker is built from this file of the library. */
const WORKER_MODULE = /pdfjs-dist[\\/]build[\\/]pdf\.worker\.mjs(\?.*)?$/;

const LIBRARY_CHECK = 'if (maxImageSize !== -1 && w * h > maxImageSize) {';

/**
 * A soft mask or a mask has its own size and is decoded into memory like the picture's. A side that
 * is not a positive number is taken from the picture, as the library does when it draws.
 */
const CHECK_WITH_MASKS = `if (maxImageSize !== -1 && (w * h > maxImageSize || ["SMask", "Mask"].some((key) => {
      const mask = dict.get(key)?.dict;
      if (!mask) return false;
      const side = (value, parent) => typeof value === "number" && value > 0 ? value : parent;
      return side(mask.get("W", "Width"), w) * side(mask.get("H", "Height"), h) > maxImageSize;
    }))) {`;

/** Where the library reads a JPEG 2000 picture's real size, before it decodes it. */
const JPX_SIZE_READ = '} = JpxImage.parseImageProperties(image.stream));';

/**
 * A JPEG 2000 picture states its size in its own data, which may be far more than the PDF says.
 * The library decodes by the data, and its own check looks only at the PDF.
 */
const CHECK_JPX = `${JPX_SIZE_READ}
        if (image.width * image.height > ${String(MAX_IMAGE_PIXELS)}) {
          throw new Error("Image exceeded maximum allowed size and was removed.");
        }`;

function replaceOnce(code: string, expected: string, replacement: string, what: string): string {
  const found = code.split(expected).length - 1;
  if (found !== 1) {
    throw new Error(
      `pdfjs size limit: expected the library's ${what} once, found it ${String(found)} times.`,
    );
  }
  return code.replace(expected, () => replacement);
}

/**
 * The library's size limit for pictures, extended to their masks and to the size JPEG 2000 data
 * states. It is for files as drawing tools write them, not a defence against a file built to get
 * round it. It fails the build when the library no longer reads as expected, so that an upgrade
 * cannot drop the limit in silence.
 */
export function withSizeLimits(code: string): string {
  const masked = replaceOnce(code, LIBRARY_CHECK, CHECK_WITH_MASKS, 'picture size check');
  return replaceOnce(masked, JPX_SIZE_READ, CHECK_JPX, 'JPEG 2000 size reading');
}

export function pdfjsSizeLimits(): Plugin {
  return {
    name: 'pm:pdfjs-size-limits',
    // The dev server would otherwise bundle the worker ahead of time, past this transform.
    config: () => ({ optimizeDeps: { exclude: ['pdfjs-dist/build/pdf.worker.mjs'] } }),
    transform(code, id) {
      return WORKER_MODULE.test(id) ? { code: withSizeLimits(code), map: null } : undefined;
    },
  };
}
