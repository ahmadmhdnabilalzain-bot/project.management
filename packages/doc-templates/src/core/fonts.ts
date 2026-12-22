/**
 * The bundled fonts, pinned by hash (ADR-0017 D2, L-063): the app's typefaces, IBM Plex Sans
 * and Alexandria, with Noto behind them for a glyph neither has. All are SIL Open Font License
 * 1.1 and unmodified, and each names the licence text shipped beside it (see fonts/README.md).
 */
import type { FontFile } from './types.js';

export const FONT_DIRECTORY: URL = new URL('../../fonts/', import.meta.url);

interface Family {
  /** The name templates use in CSS. */
  readonly family: string;
  readonly licence: string;
  /** Set on the faces that draw Arabic; see `ARABIC_FACE`. */
  readonly arabic?: true;
  readonly regular: FontFile;
  readonly bold: FontFile;
}

/** In fallback order: Latin text and digits come from the first, Arabic from the second. */
export const FONT_FAMILIES: readonly Family[] = [
  {
    family: 'PM Latin',
    licence: 'OFL-IBMPlexSans.txt',
    regular: {
      name: 'IBMPlexSans_400Regular.ttf',
      sha256: '8685116dfbcfa639621631c4af0ad62e52ddeb9979acbec0007ccef2e4801a27',
    },
    bold: {
      name: 'IBMPlexSans_700Bold.ttf',
      sha256: 'cf74841e461235ac7205369329b14fd13a126af4c93927f8b287cad9aa6ffaab',
    },
  },
  {
    family: 'PM Arabic',
    licence: 'OFL-Alexandria.txt',
    arabic: true,
    regular: {
      name: 'Alexandria_400Regular.ttf',
      sha256: '1c66b216566da52817abd1ff7500c2817486645d089a54c0389751cd4d0c6b17',
    },
    bold: {
      name: 'Alexandria_700Bold.ttf',
      sha256: '7c79ced75e6c6bc95a3bda85f867813d122f39afb61c6566c3c6a18c1e68b7c3',
    },
  },
  {
    family: 'PM Fallback',
    licence: 'OFL-Noto.txt',
    regular: {
      name: 'NotoSans-Regular.ttf',
      sha256: '89c3c497f618fdaa0b2d1e98fef93582f28c71debd2c4a8cdf41f190ced2909d',
    },
    bold: {
      name: 'NotoSans-Bold.ttf',
      sha256: 'e83493c945848ecd4a9ad0f6d19164541a0d3e23a9c952304a00a46e00272ac5',
    },
  },
  {
    family: 'PM Fallback Arabic',
    licence: 'OFL-Noto.txt',
    arabic: true,
    regular: {
      name: 'NotoSansArabic-Regular.ttf',
      sha256: '504d7407d86875acf7d04dfaa0fd7524d0b8797723bc4aa18022f29db25b0b6e',
    },
    bold: {
      name: 'NotoSansArabic-Bold.ttf',
      sha256: 'ded6fc7359ca36d15d7aab9ef0c066e21ce48b26a069994d6602fa2cb9a1b952',
    },
  },
];

export const BUNDLED_FONTS: readonly FontFile[] = FONT_FAMILIES.flatMap(({ regular, bold }) => [
  regular,
  bold,
]);

/** The `font-family` value of every template: the browser picks per character. */
export const FONT_STACK = FONT_FAMILIES.map(({ family }) => `'${family}'`).join(',');

/**
 * The `ccmp` step composes a shadda and a vowel mark into one glyph that has no Unicode
 * mapping, so both marks vanish from the PDF's text and the file is not PDF/A. Without it
 * they stay two mapped marks. Only the Arabic faces: in the Latin ones it places accents.
 */
const ARABIC_FACE = ";font-feature-settings:'ccmp' 0";

const face = (family: Family, weight: 400 | 700, font: FontFile): string =>
  `@font-face{font-family:'${family.family}';font-weight:${weight};src:url('${font.name}') format('truetype')${family.arabic ? ARABIC_FACE : ''}}`;

export const FONT_FACE_CSS = FONT_FAMILIES.flatMap((family) => [
  face(family, 400, family.regular),
  face(family, 700, family.bold),
]).join('\n');
