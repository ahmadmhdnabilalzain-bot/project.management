import type { Plugin } from 'vite';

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

/**
 * The library's size limit for pictures, extended to their masks. It fails the build when the
 * library no longer reads as expected, so that an upgrade cannot drop the limit in silence.
 */
export function withMaskLimit(code: string): string {
  const found = code.split(LIBRARY_CHECK).length - 1;
  if (found !== 1) {
    throw new Error(
      `pdfjs mask limit: expected the library's picture size check once, found it ${String(found)} times.`,
    );
  }
  return code.replace(LIBRARY_CHECK, () => CHECK_WITH_MASKS);
}

export function pdfjsMaskLimit(): Plugin {
  return {
    name: 'pm:pdfjs-mask-limit',
    // The dev server would otherwise bundle the worker ahead of time, past this transform.
    config: () => ({ optimizeDeps: { exclude: ['pdfjs-dist/build/pdf.worker.mjs'] } }),
    transform(code, id) {
      return WORKER_MODULE.test(id) ? { code: withMaskLimit(code), map: null } : undefined;
    },
  };
}
