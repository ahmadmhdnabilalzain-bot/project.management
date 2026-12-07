import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ChartSizing } from './types.js';

export interface CanvasSize {
  readonly width: number;
  readonly height: number;
}

export const DEFAULT_WIDTH = 640;
export const DEFAULT_ASPECT_RATIO = 1.6;

interface ChartCanvasProps extends ChartSizing {
  readonly children: (size: CanvasSize) => ReactNode;
}

/**
 * Gives the chart a pixel size. With `width` set the size is fixed (server render, report PDF).
 * Without it the canvas fills its container and follows it, and its height is reserved from the
 * aspect ratio before the first measure so a late chart cannot shift the page (CLS).
 */
export function ChartCanvas({ width, height, aspectRatio, children }: ChartCanvasProps) {
  const ratio = aspectRatio ?? DEFAULT_ASPECT_RATIO;
  const ref = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(DEFAULT_WIDTH);

  useLayoutEffect(() => {
    const element = ref.current;
    if (width !== undefined || element === null || typeof ResizeObserver === 'undefined') return;
    const apply = (next: number): void => {
      const rounded = Math.round(next);
      if (rounded > 0) setMeasured((current) => (current === rounded ? current : rounded));
    };
    apply(element.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) apply(entry.contentRect.width);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [width]);

  if (width !== undefined) {
    return <>{children({ width, height: height ?? Math.round(width / ratio) })}</>;
  }
  const usedHeight = height ?? Math.round(measured / ratio);
  return (
    <div
      ref={ref}
      style={{
        inlineSize: '100%',
        ...(height === undefined ? { aspectRatio: String(ratio) } : { blockSize: height }),
      }}
    >
      {children({ width: measured, height: usedHeight })}
    </div>
  );
}
