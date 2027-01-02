/** Two things laid over one sheet, such as notes and pins, as the one layer the viewer takes. */
import type { SheetLayer } from './sheet-layer';

/**
 * `top` is drawn over `under` and is asked for a key first; `under` gets what `top` does not use.
 * Each keeps its place in the tree whether or not the other is there, so that one arriving or
 * leaving never remounts the other: a stroke or half-typed words would be lost.
 */
export function combineLayers(
  under: SheetLayer | undefined,
  top: SheetLayer | undefined,
): SheetLayer | undefined {
  if (!under && !top) return undefined;
  return {
    header: (leave) => (
      <>
        {under?.header(leave)}
        {top?.header(leave)}
      </>
    ),
    toolbar: () => (
      <>
        {under?.toolbar()}
        {top?.toolbar()}
      </>
    ),
    overlay: (page) => (
      <>
        {under?.overlay(page)}
        {top?.overlay(page)}
      </>
    ),
    // The list a person is more likely to act on comes first.
    aside: (
      <>
        {top?.aside}
        {under?.aside}
      </>
    ),
    isPanning: (under?.isPanning ?? true) && (top?.isPanning ?? true),
    focus: top?.focus ?? under?.focus,
    keysWanted: top?.keysWanted ?? under?.keysWanted,
    onKeyDown: (event, centre) =>
      top?.onKeyDown(event, centre) === true || under?.onKeyDown(event, centre) === true,
  };
}
