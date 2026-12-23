/** The pages of a review sheet, as far as they are known before rendering. */
import type { RenderContext } from '../../../core/template.js';
import type { PageLayout, RunningFooter } from '../../../core/types.js';
import { REVIEW_SHEET_MESSAGES } from './messages.js';
import { numberLines } from './styles.js';
import type { ReviewSheetModel } from './schema.js';

export const runningFooter = ({
  data,
  locale,
  digits,
}: RenderContext<ReviewSheetModel>): RunningFooter => ({
  locale,
  digits,
  reference: [
    data.project.code,
    numberLines(data.submittal.number),
    `${REVIEW_SHEET_MESSAGES[locale].footerRevision} ${data.submittal.revision}`,
  ].join(' · '),
  pageLabel: REVIEW_SHEET_MESSAGES[locale].page,
  ofLabel: REVIEW_SHEET_MESSAGES[locale].pageOf,
});

/** The number printed beside a comment. It also tells the renderer which pages hold rows. */
export const commentNumber = (index: number): string => `C-${String(index + 1).padStart(3, '0')}`;

// Measured on the renderer (A4, this stylesheet).
const PAGE_PT = 700;
/** Masthead, facts, the stamp, the signature place and the legend. */
const HEADING_PT = 560;
const DOCUMENT_PT = 20;
const TITLE_CHARS_PER_LINE = 60;
const ROW_PADDING_PT = 11;
const LINE_PT = { en: 13, ar: 15 } as const;
const COMMENT_CHARS_PER_LINE = { en: 68, ar: 55 } as const;
/** Capitals are wider: each counts as half a character more. */
const widthOf = (text: string): number => text.length + (text.match(/[A-Z]/g)?.length ?? 0) / 2;

function estimatePages({ data, locale }: RenderContext<ReviewSheetModel>): number {
  const linesOf = (text: string): number =>
    text
      .split('\n')
      .reduce(
        (lines, part) =>
          lines + Math.max(1, Math.ceil(widthOf(part) / COMMENT_CHARS_PER_LINE[locale])),
        0,
      );
  const comments = data.comments.reduce((total, { text, reference }) => {
    const lines = linesOf(text) + (reference === undefined ? 0 : 1);
    return total + ROW_PADDING_PT + LINE_PT[locale] * lines;
  }, 0);
  const documents = data.documents.reduce((total, { title }) => {
    const wraps = Math.ceil(widthOf(title) / TITLE_CHARS_PER_LINE) - 1;
    return total + DOCUMENT_PT + LINE_PT[locale] * wraps;
  }, 0);
  return Math.ceil((HEADING_PT + documents + comments) / PAGE_PT);
}

export const reviewSheetLayout = (context: RenderContext<ReviewSheetModel>): PageLayout => ({
  footer: runningFooter(context),
  tableRowKeys: context.data.comments.map((_, index) => commentNumber(index)),
  estimatedPages: estimatePages(context),
});
