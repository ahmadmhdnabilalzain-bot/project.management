/** Made-up pages for the tests: an A1 sheet, landscape, with text placed by its baseline. */
import type { PageText, TextPiece } from './types.js';

const WIDTH = 2384;
const HEIGHT = 1684;

/** `x` and `y` as fractions from the top left, `y` the baseline; `size` in points. */
export function text(words: string, x: number, y: number, size = 8): TextPiece {
  return {
    text: words,
    box: {
      x,
      y: y - size / HEIGHT,
      width: (words.length * size * 0.55) / WIDTH,
      height: size / HEIGHT,
    },
  };
}

export const page = (...pieces: TextPiece[]): PageText => ({ aspect: WIDTH / HEIGHT, pieces });
