import { describe, expect, it } from 'vitest';
import { FONT_FACE_CSS } from '../src/core/fonts.js';

describe('font faces', () => {
  it('turns_glyph_composition_off_on_the_arabic_faces_only', () => {
    const off = FONT_FACE_CSS.split('\n')
      .filter((rule) => rule.includes("'ccmp' 0"))
      .map((rule) => /font-family:'([^']+)'/.exec(rule)?.[1]);
    expect(off).toEqual(['PM Arabic', 'PM Arabic', 'PM Fallback Arabic', 'PM Fallback Arabic']);
  });
});
