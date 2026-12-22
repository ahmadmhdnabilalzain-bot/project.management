/** The pages of a transmittal sheet, as far as they are known before rendering. */
import type { RenderContext } from '../../../core/template.js';
import type { PageLayout, RunningFooter } from '../../../core/types.js';
import { TRANSMITTAL_MESSAGES } from './messages.js';
import type { TransmittalModel } from './schema.js';

export const runningFooter = ({
  data,
  locale,
  digits,
}: RenderContext<TransmittalModel>): RunningFooter => ({
  locale,
  digits,
  reference: `${data.project.code} · ${data.transmittalNumber}`,
  pageLabel: TRANSMITTAL_MESSAGES[locale].page,
  ofLabel: TRANSMITTAL_MESSAGES[locale].pageOf,
});

// Measured on the renderer (A4, this stylesheet): a row is its padding and its longest cell.
const PAGE_PT = 700;
const HEADING_PT = 500;
const ROW_PADDING_PT = 11;
const LINE_PT = { en: 13, ar: 15 } as const;
const TITLE_CHARS_PER_LINE = { en: 45, ar: 35 } as const;
const NUMBER_CHARS_PER_LINE = 22;
/** Capitals are wider: each counts as half a character more. */
const widthOf = (text: string): number => text.length + (text.match(/[A-Z]/g)?.length ?? 0) / 2;

function estimatePages({ data, locale }: RenderContext<TransmittalModel>): number {
  const rows = data.items.reduce((total, { documentNumber, title }) => {
    const lines = Math.max(
      Math.ceil(documentNumber.length / NUMBER_CHARS_PER_LINE),
      Math.ceil(widthOf(title) / TITLE_CHARS_PER_LINE[locale]),
    );
    return total + ROW_PADDING_PT + LINE_PT[locale] * lines;
  }, 0);
  return Math.ceil((HEADING_PT + rows) / PAGE_PT);
}

export const transmittalLayout = (context: RenderContext<TransmittalModel>): PageLayout => ({
  footer: runningFooter(context),
  tableRowKeys: context.data.items.map(({ documentNumber }) => documentNumber),
  estimatedPages: estimatePages(context),
});
