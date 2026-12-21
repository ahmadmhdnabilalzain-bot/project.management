import { describe, expect, it } from 'vitest';
import { anchorExtending, spreadLabels, truncateLabel } from './text-layout.js';

describe('anchorExtending', () => {
  it('uses start for text that runs to the right in a left-to-right document', () => {
    expect(anchorExtending('right', 'ltr')).toBe('start');
    expect(anchorExtending('left', 'ltr')).toBe('end');
  });

  it('swaps in a right-to-left document, where SVG start and end follow the text direction', () => {
    expect(anchorExtending('right', 'rtl')).toBe('end');
    expect(anchorExtending('left', 'rtl')).toBe('start');
  });
});

describe('truncateLabel', () => {
  it('keeps a label that fits', () => {
    expect(truncateLabel('Planned', 10)).toBe('Planned');
  });

  it('cuts to the limit with an ellipsis', () => {
    const cut = truncateLabel('Mechanical, electrical and plumbing', 12);
    expect(Array.from(cut)).toHaveLength(12);
    expect(cut.endsWith('…')).toBe(true);
  });

  it('does not split a letter that is made of several code points', () => {
    const cut = truncateLabel('éééé', 3);
    expect(cut).toBe('éé…');
  });
});

describe('spreadLabels', () => {
  it('leaves labels that are far apart where they are', () => {
    expect(spreadLabels([20, 80, 140], 14, 0, 200)).toEqual([20, 80, 140]);
  });

  it('pushes labels that collide apart and keeps their order', () => {
    const result = spreadLabels([100, 102, 101], 14, 0, 300);
    const [a = 0, b = 0, c = 0] = result;
    const [low = 0, mid = 0, high = 0] = [...result].sort((x, y) => x - y);
    expect(mid - low).toBeGreaterThanOrEqual(14);
    expect(high - mid).toBeGreaterThanOrEqual(14);
    expect(a).toBeLessThan(c); // inputs 100, 102, 101 keep their order on screen
    expect(c).toBeLessThan(b);
  });

  it('pulls a stack that would overflow the bottom edge back inside the plot', () => {
    const result = spreadLabels([196, 197, 198], 14, 0, 200);
    expect(Math.max(...result)).toBeLessThanOrEqual(200);
    expect(Math.min(...result)).toBeGreaterThanOrEqual(0);
  });
});
