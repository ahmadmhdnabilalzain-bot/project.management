/**
 * Moving about a sheet that can be drawn on: two fingers pan and pinch, a finger pans once a stylus
 * has been used (so a resting palm draws nothing), the middle button or a held space bar drags, and
 * the wheel zooms towards the pointer. What is left over belongs to the drawing.
 */
import { useEffect, useRef, type RefObject } from 'react';

/** `scale` as a multiple of "fit the width", keeping the point under `client` where it is. */
export type ZoomAt = (scale: number, client: { readonly x: number; readonly y: number }) => void;

interface Gestures {
  readonly isEnabled: boolean;
  readonly isPanning: boolean;
  /** The plain wheel zooms only where there is no page behind the sheet to scroll. */
  readonly isWheelZoom: boolean;
  readonly scale: () => number;
  readonly zoomAt: ZoomAt;
}

/** How much one wheel notch or pinch step changes the zoom. */
const WHEEL_RATE = 0.0022;

interface Pointer {
  x: number;
  y: number;
}

export function useSheetGestures(frameRef: RefObject<HTMLElement | null>, gestures: Gestures) {
  const current = useRef(gestures);
  useEffect(() => {
    current.current = gestures;
  });
  const { isEnabled } = gestures;

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !isEnabled) return undefined;
    const touches = new Map<number, Pointer>();
    let dragging: { id: number; x: number; y: number } | undefined;
    let pinch: { distance: number; scale: number; x: number; y: number } | undefined;
    let hasStylus = false;
    let isSpaceHeld = false;

    /** Drags the sheet; where it can go no further, a finger takes the page along. */
    const drag = (dx: number, dy: number, isTouch: boolean) => {
      const top = frame.scrollTop;
      frame.scrollLeft -= dx;
      frame.scrollTop -= dy;
      const left = dy - (top - frame.scrollTop);
      if (isTouch && Math.abs(left) >= 1) window.scrollBy(0, -left);
    };

    const middle = () => {
      const [a, b] = [...touches.values()] as [Pointer, Pointer];
      return {
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      };
    };

    /** A pointer taken for moving the sheet is not also a stroke. */
    const claim = (event: PointerEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };

    const down = (event: PointerEvent) => {
      if (event.pointerType === 'pen') hasStylus = true;
      // Whatever is written on the sheet, such as a note being typed, keeps its own pointer.
      if (event.target instanceof Element && event.target.closest('[data-sheet-form]')) return;
      if (event.pointerType === 'touch') {
        touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (touches.size === 2) {
          const { x, y, distance } = middle();
          pinch = { distance, scale: current.current.scale(), x, y };
          dragging = undefined;
          claim(event);
          return;
        }
        if (touches.size > 2) {
          claim(event);
          return;
        }
      }
      const isDrag =
        event.button === 1 ||
        isSpaceHeld ||
        (event.button === 0 &&
          (current.current.isPanning || (event.pointerType === 'touch' && hasStylus)));
      if (!isDrag) return;
      dragging = { id: event.pointerId, x: event.clientX, y: event.clientY };
      claim(event);
    };

    const move = (event: PointerEvent) => {
      const touch = touches.get(event.pointerId);
      if (touch) {
        touch.x = event.clientX;
        touch.y = event.clientY;
      }
      if (pinch && touches.size === 2) {
        const { x, y, distance } = middle();
        drag(x - pinch.x, y - pinch.y, true);
        pinch.x = x;
        pinch.y = y;
        current.current.zoomAt((pinch.scale * distance) / pinch.distance, { x, y });
      } else if (dragging?.id === event.pointerId) {
        const { clientX, clientY, pointerType } = event;
        drag(clientX - dragging.x, clientY - dragging.y, pointerType === 'touch');
        dragging.x = event.clientX;
        dragging.y = event.clientY;
      }
    };

    const up = (event: PointerEvent) => {
      touches.delete(event.pointerId);
      if (touches.size < 2) pinch = undefined;
      if (dragging?.id === event.pointerId) dragging = undefined;
    };

    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey && !current.current.isWheelZoom) return;
      event.preventDefault();
      // Lines, as some mice report them, are far coarser than pixels.
      const delta = event.deltaMode === 1 ? event.deltaY * 20 : event.deltaY;
      const factor = Math.exp(-Math.max(-120, Math.min(120, delta)) * WHEEL_RATE);
      current.current.zoomAt(current.current.scale() * factor, {
        x: event.clientX,
        y: event.clientY,
      });
    };

    const key = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      const target = event.target;
      // A space in a text is a space.
      if (target instanceof Element && target.closest('textarea, input, button')) return;
      isSpaceHeld = event.type === 'keydown';
      if (target === frame) event.preventDefault();
    };

    frame.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    frame.addEventListener('wheel', wheel, { passive: false });
    return () => {
      frame.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
      frame.removeEventListener('wheel', wheel);
    };
  }, [frameRef, isEnabled]);
}
