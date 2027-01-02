import { describe, expect, it } from 'vitest';
import { renderScale } from './render-size.js';

const limits = { dpi: 300, maxPixels: 12_000_000 };

describe('the size a page is drawn at', () => {
  it('draws an A4 page at 300 dots to the inch', () => {
    expect(renderScale({ width: 595, height: 842 }, limits)).toBeCloseTo(300 / 72);
  });

  it('draws a large sheet smaller, within the pixels allowed', () => {
    const a0 = { width: 2384, height: 3370 };
    const scale = renderScale(a0, limits);

    expect(scale).toBeLessThan(300 / 72);
    expect(a0.width * scale * a0.height * scale).toBeCloseTo(limits.maxPixels, -1);
  });
});
