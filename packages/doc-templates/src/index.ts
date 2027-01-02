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
export { REVIEW_CODES, type ReviewCode } from './core/review-codes.js';
export {
  MAX_COMMENTS,
  MAX_REVIEWED_DOCUMENTS,
  type ReviewSheetData,
  SUBMITTAL_KINDS,
} from './templates/review-sheet/v1/schema.js';
export { reviewSheetV1 } from './templates/review-sheet/v1/template.js';
export { footerText, pageFurnitureCss } from './core/page-furniture.js';
export { pageText, tableHeaderTexts } from './core/page-text.js';
export { type ReviewStampData } from './templates/review-stamp/v1/schema.js';
export { reviewStampV1 } from './templates/review-stamp/v1/template.js';
export { stampScale } from './templates/review-stamp/v1/styles.js';
export { REVIEWER_ROLE_NAMES, reviewerRoleName } from './core/reviewer-roles.js';
export {
  fittedLine,
  MAX_COLUMNS as MAX_TABLE_EXPORT_COLUMNS,
  type TableExportData,
} from './templates/table-export/v1/schema.js';
export { tableExportV1 } from './templates/table-export/v1/template.js';
export {
  MAX_MINUTES_ATTENDEES,
  MAX_MINUTES_ITEMS,
  type MeetingMinutesData,
} from './templates/meeting-minutes/v1/schema.js';
export { meetingMinutesV1 } from './templates/meeting-minutes/v1/template.js';
