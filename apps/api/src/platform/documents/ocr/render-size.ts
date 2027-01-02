/** A PDF measures in points, 72 to the inch. */
const POINTS_PER_INCH = 72;

/**
 * How much a page is enlarged when it is drawn: to `dpi`, which print is read well at, unless the
 * picture would pass `maxPixels` (a large drawing sheet).
 */
export function renderScale(
  page: { readonly width: number; readonly height: number },
  { dpi, maxPixels }: { readonly dpi: number; readonly maxPixels: number },
): number {
  const wanted = dpi / POINTS_PER_INCH;
  const pixels = page.width * page.height * wanted * wanted;
  return pixels <= maxPixels ? wanted : Math.sqrt(maxPixels / (page.width * page.height));
}
