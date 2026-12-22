/** Public surface of `@pm/doc-templates`. Consumers import from here only. */
export { type InputIssue, TemplateInputError } from './core/errors.js';
export {
  BUNDLED_FONTS,
  FONT_DIRECTORY,
  FONT_FACE_CSS,
  FONT_FAMILIES,
  FONT_STACK,
} from './core/fonts.js';
export { createFormatters, type Formatters } from './core/formats.js';
export { covers, findGlyphGaps, type GlyphGap, readCoverage } from './core/glyphs.js';
export { MAX_IMAGE_BYTES, MAX_IMAGE_SIDE_PX } from './core/image.js';
export type { ComposeRequest, DocumentTemplate } from './core/template.js';
export type { DocumentTheme } from './core/theme.js';
export type {
  BundleAsset,
  DocumentDigits,
  DocumentLocale,
  FontFile,
  PageLayout,
  RenderBundle,
  RunningFooter,
  TemplateManifest,
} from './core/types.js';
export {
  DELIVERY_METHODS,
  MAX_ITEMS,
  TRANSMITTAL_PURPOSES,
  type TransmittalData,
} from './templates/transmittal/v1/schema.js';
export { transmittalV1 } from './templates/transmittal/v1/template.js';
export { footerText, pageFurnitureCss } from './core/page-furniture.js';
export { pageText, tableHeaderTexts } from './core/page-text.js';
