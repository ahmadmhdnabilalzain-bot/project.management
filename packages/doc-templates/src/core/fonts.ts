/**
 * The bundled fonts, pinned by hash. Noto, SIL Open Font License 1.1, unmodified files from
 * the renderer image's own `fonts-noto-core` package (see fonts/README.md).
 */
import type { FontFile } from './types.js';

export const FONT_DIRECTORY: URL = new URL('../../fonts/', import.meta.url);

export const LATIN_REGULAR: FontFile = {
  name: 'NotoSans-Regular.ttf',
  sha256: '89c3c497f618fdaa0b2d1e98fef93582f28c71debd2c4a8cdf41f190ced2909d',
};
export const LATIN_BOLD: FontFile = {
  name: 'NotoSans-Bold.ttf',
  sha256: 'e83493c945848ecd4a9ad0f6d19164541a0d3e23a9c952304a00a46e00272ac5',
};
export const ARABIC_REGULAR: FontFile = {
  name: 'NotoSansArabic-Regular.ttf',
  sha256: '504d7407d86875acf7d04dfaa0fd7524d0b8797723bc4aa18022f29db25b0b6e',
};
export const ARABIC_BOLD: FontFile = {
  name: 'NotoSansArabic-Bold.ttf',
  sha256: 'ded6fc7359ca36d15d7aab9ef0c066e21ce48b26a069994d6602fa2cb9a1b952',
};

export const BUNDLED_FONTS: readonly FontFile[] = [
  LATIN_REGULAR,
  LATIN_BOLD,
  ARABIC_REGULAR,
  ARABIC_BOLD,
];

const FACES: readonly (readonly [family: string, font: FontFile, weight: 400 | 700])[] = [
  ['PM Latin', LATIN_REGULAR, 400],
  ['PM Latin', LATIN_BOLD, 700],
  ['PM Arabic', ARABIC_REGULAR, 400],
  ['PM Arabic', ARABIC_BOLD, 700],
];

export const FONT_FACE_CSS = FACES.map(
  ([family, font, weight]) =>
    `@font-face{font-family:'${family}';font-weight:${weight};src:url('${font.name}') format('truetype')}`,
).join('\n');
