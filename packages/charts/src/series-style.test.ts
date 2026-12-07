import { describe, expect, it } from 'vitest';
import { ChartDataError } from './errors.js';
import { MAX_SERIES, colourVar, isStrokeMarker, markerPath, seriesStyle } from './series-style.js';

describe('seriesStyle', () => {
  const styles = Array.from({ length: MAX_SERIES }, (_, i) => seriesStyle(i));

  it('gives each series its own colour, dash and marker, so colour is never the only carrier', () => {
    expect(new Set(styles.map((s) => s.colourIndex)).size).toBe(MAX_SERIES);
    expect(new Set(styles.map((s) => s.dash)).size).toBe(MAX_SERIES);
    expect(new Set(styles.map((s) => s.marker)).size).toBe(MAX_SERIES);
  });

  it('draws the first series solid', () => {
    expect(styles[0]?.dash).toBeNull();
  });

  it('refuses a seventh series instead of cycling the palette', () => {
    expect(() => seriesStyle(MAX_SERIES, 'series "x"')).toThrow(
      /CHART_TOO_MANY_SERIES.*series "x"/,
    );
  });
});

describe('colourVar', () => {
  it('names a design token, never a colour value', () => {
    expect(colourVar(0)).toBe('var(--color-chart-1)');
    expect(colourVar(5)).toBe('var(--color-chart-6)');
  });
});

describe('markers', () => {
  it('draws every shape as a distinct path around the centre', () => {
    const shapes = ['circle', 'square', 'triangle', 'diamond', 'cross', 'plus'] as const;
    const paths = shapes.map((shape) => markerPath(shape, 10, 20, 4));
    expect(new Set(paths).size).toBe(shapes.length);
    expect(paths.every((path) => path.startsWith('M'))).toBe(true);
  });

  it('treats only cross and plus as strokes', () => {
    expect(isStrokeMarker('cross')).toBe(true);
    expect(isStrokeMarker('plus')).toBe(true);
    expect(isStrokeMarker('circle')).toBe(false);
  });
});

describe('ChartDataError', () => {
  it('carries a stable code and prefixes the message with it', () => {
    const error = new ChartDataError('CHART_NO_DATA', 'nothing to draw');
    expect(error.code).toBe('CHART_NO_DATA');
    expect(error.message).toBe('CHART_NO_DATA: nothing to draw');
    expect(error.name).toBe('ChartDataError');
  });
});
