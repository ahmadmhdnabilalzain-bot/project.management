/**
 * Tells a tap from a drag. The furthest the pointer got is what counts, also outside what was
 * pressed: a sheet dragged away and brought back was moved, not tapped.
 */
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

/** A pointer that travelled this far was moving the sheet. */
const DRAG_PX = 6;

interface At {
  readonly clientX: number;
  readonly clientY: number;
}

export function useTap() {
  const pressed = useRef<{ from: At; furthest: number }>(undefined);
  const stop = useRef<() => void>(undefined);
  useEffect(() => () => stop.current?.(), []);

  const travelled = (from: At, to: At) =>
    Math.hypot(to.clientX - from.clientX, to.clientY - from.clientY);

  return {
    press: (event: ReactPointerEvent) => {
      stop.current?.();
      const press = { from: { clientX: event.clientX, clientY: event.clientY }, furthest: 0 };
      pressed.current = press;
      const move = (to: PointerEvent) => {
        press.furthest = Math.max(press.furthest, travelled(press.from, to));
      };
      const end = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
      stop.current = end;
    },
    /** Asked by the click that ends a press. A click with no press, such as by keys, is a tap. */
    wasDrag: (event: At): boolean => {
      const press = pressed.current;
      pressed.current = undefined;
      if (!press) return false;
      return Math.max(press.furthest, travelled(press.from, event)) > DRAG_PX;
    },
  };
}
