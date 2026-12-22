import { describe, expect, it } from 'vitest';
import { isBlank } from './sheet-blank';

const pixels = (...rgba: number[]) => new Uint8ClampedArray(rgba);

describe('a blank page', () => {
  it('is_white_or_untouched_everywhere', () => {
    expect(isBlank(pixels(255, 255, 255, 255, 0, 0, 0, 0))).toBe(true);
  });

  it('is_not_blank_with_any_ink_however_faint', () => {
    expect(isBlank(pixels(255, 255, 255, 255, 255, 254, 255, 255))).toBe(false);
  });
});
