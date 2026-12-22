import { useEffect, type RefObject } from 'react';
import { visibleRegion, type Region } from './sheet-geometry';
import type { DrawnPage, Sheet, SheetRender } from './sheet-renderer';

/** Scrolling settles before the part on screen is drawn again. */
export const DETAIL_PAUSE_MS = 120;

/** Puts a finished drawing on the visible canvas in one step, so nothing flickers. */
function show(canvas: HTMLCanvasElement, drawing: HTMLCanvasElement, region: Region) {
  canvas.width = drawing.width;
  canvas.height = drawing.height;
  canvas.getContext('2d')?.drawImage(drawing, 0, 0);
  Object.assign(canvas.style, {
    insetInlineStart: `${String(region.x)}px`,
    insetBlockStart: `${String(region.y)}px`,
    width: `${String(region.width)}px`,
    height: `${String(region.height)}px`,
  });
  canvas.hidden = false;
}

/**
 * Keeps the part of a zoomed page that is on screen sharp, over the whole-page drawing. Does
 * nothing while that drawing is sharp enough by itself.
 */
export function useSheetDetail(
  sheet: Sheet | undefined,
  page: number,
  drawn: DrawnPage | undefined,
  frameRef: RefObject<HTMLElement | null>,
  detailRef: RefObject<HTMLCanvasElement | null>,
  onFailure: (error: unknown) => void,
) {
  useEffect(() => {
    const scroller = frameRef.current;
    const canvas = detailRef.current;
    if (!canvas) return undefined;
    // What is on the canvas belongs to another page or zoom.
    canvas.hidden = true;
    if (!sheet || !drawn || drawn.isSharp || !scroller) return undefined;

    let rendering: SheetRender<Region> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isGone = false;
    const redraw = () => {
      rendering?.cancel();
      const region = visibleRegion(scroller, drawn);
      if (region.width <= 0 || region.height <= 0) return;
      const offscreen = document.createElement('canvas');
      const current = sheet.renderRegion(page, offscreen, drawn.width, region);
      rendering = current;
      current.done.then(
        (result) => {
          if (result && !isGone && rendering === current) show(canvas, offscreen, result);
        },
        (error: unknown) => {
          if (!isGone && rendering === current) onFailure(error);
        },
      );
    };
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(redraw, DETAIL_PAUSE_MS);
    };
    redraw();
    scroller.addEventListener('scroll', later, { passive: true });
    return () => {
      isGone = true;
      clearTimeout(timer);
      rendering?.cancel();
      scroller.removeEventListener('scroll', later);
    };
  }, [sheet, page, drawn, frameRef, detailRef, onFailure]);
}
