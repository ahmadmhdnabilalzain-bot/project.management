/**
 * How sharply a sheet can be drawn within a fixed amount of memory. The whole page is drawn once,
 * up to a capped size; when that is not sharp enough for the zoom, the part on screen is drawn
 * again over it, at the screen's own resolution.
 */

/**
 * The most pixels one picture may have. Sized for a 4 GB site tablet; the measurements are in the
 * web design of document control. A larger picture is left out, and the page says so.
 */
export const MAX_IMAGE_PIXELS = 40_000_000;

/** A canvas larger than this on either side is more than a phone or laptop should give. */
export const MAX_PAGE_SIDE = 4096;
/** The canvas over the visible part: about 32 MB at four bytes a pixel. */
export const MAX_DETAIL_PIXELS = 8_000_000;

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** A rectangle of the page, in CSS pixels from its top-left corner. */
export interface Region extends Size {
  readonly x: number;
  readonly y: number;
}

/** Device pixels per point for the whole page, and whether that is as sharp as the screen. */
export function pageScale(natural: Size, cssWidth: number, pixelRatio: number) {
  const wanted = (cssWidth / natural.width) * pixelRatio;
  const limit = MAX_PAGE_SIDE / Math.max(natural.width, natural.height);
  return { scale: Math.min(wanted, limit), isSharp: wanted <= limit };
}

/** Device pixels per CSS pixel for a region: the screen's, unless that would pass the budget. */
export function regionRatio(region: Size, pixelRatio: number): number {
  return Math.min(pixelRatio, Math.sqrt(MAX_DETAIL_PIXELS / (region.width * region.height)));
}

/** The part of the page that a scrolled frame shows. */
export function visibleRegion(
  frame: {
    readonly scrollLeft: number;
    readonly scrollTop: number;
    readonly clientWidth: number;
    readonly clientHeight: number;
  },
  page: Size,
): Region {
  const x = Math.min(Math.max(0, Math.floor(frame.scrollLeft)), page.width);
  const y = Math.min(Math.max(0, Math.floor(frame.scrollTop)), page.height);
  return {
    x,
    y,
    width: Math.min(Math.ceil(frame.clientWidth), page.width - x),
    height: Math.min(Math.ceil(frame.clientHeight), page.height - y),
  };
}
