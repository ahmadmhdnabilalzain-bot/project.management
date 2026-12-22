/**
 * Whether nothing at all was drawn on a page. The library leaves out a picture over its size limit
 * and says so to nobody, so a scanned sheet that is too large comes out as white paper.
 */
export function isBlank(pixels: Uint8ClampedArray): boolean {
  for (let at = 0; at < pixels.length; at += 4) {
    const isPaper =
      pixels[at + 3] === 0 ||
      (pixels[at] === 255 && pixels[at + 1] === 255 && pixels[at + 2] === 255);
    if (!isPaper) return false;
  }
  return true;
}

/** Stops at the first ink, which a drawing has near its top edge: the frame and the title block. */
export function isBlankCanvas(canvas: HTMLCanvasElement): boolean {
  const context = canvas.getContext('2d');
  if (!context || canvas.width === 0 || canvas.height === 0) return false;
  return isBlank(context.getImageData(0, 0, canvas.width, canvas.height).data);
}
