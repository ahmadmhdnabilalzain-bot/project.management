import type { Direction } from './types.js';

/**
 * SVG `text-anchor` start and end follow the text's own direction, so in Arabic they swap.
 * This returns the anchor that makes the text extend to the physical side asked for.
 */
export function anchorExtending(side: 'left' | 'right', dir: Direction): 'start' | 'end' {
  // `start` puts the text's beginning at x, so the text runs on in its reading direction.
  const readingSide = dir === 'ltr' ? 'right' : 'left';
  return side === readingSide ? 'start' : 'end';
}

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Shortens a label to `maxChars` with an ellipsis. Counts graphemes so Arabic and emoji are not cut mid-letter. */
export function truncateLabel(text: string, maxChars: number): string {
  const graphemes = Array.from(GRAPHEMES.segment(text), (part) => part.segment);
  if (graphemes.length <= maxChars) return text;
  return `${graphemes.slice(0, Math.max(1, maxChars - 1)).join('')}\u2026`;
}

/**
 * Moves labels apart vertically so two series that end at nearly the same height stay readable.
 * Input and output are y positions in the input order; the order on screen is kept.
 */
export function spreadLabels(
  ys: readonly number[],
  minGap: number,
  min: number,
  max: number,
): number[] {
  const order = ys.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y);
  const placed: number[] = [];
  for (const [i, item] of order.entries()) {
    const previous = placed[i - 1];
    placed.push(Math.max(item.y, previous === undefined ? min : previous + minGap, min));
  }
  // A pass back from the bottom edge pulls the stack inside the plot if it overflowed.
  for (let i = placed.length - 1; i >= 0; i -= 1) {
    const next = placed[i + 1];
    const limit = next === undefined ? max : next - minGap;
    placed[i] = Math.min(placed[i] ?? limit, limit);
  }
  const result: number[] = new Array<number>(ys.length).fill(0);
  for (const [i, item] of order.entries()) result[item.index] = placed[i] ?? item.y;
  return result;
}
