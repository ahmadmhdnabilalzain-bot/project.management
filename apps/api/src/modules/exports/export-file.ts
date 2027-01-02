/** The bytes of an export in either format, from one table. */
import type { ExportFormat, ExportLocale } from '@pm/contracts';
import { fittedLine, tableExportV1, TemplateInputError } from '@pm/doc-templates';
import {
  DocumentContentError,
  type DocumentRenderer,
} from '../../platform/documents/renderer/index.js';
import { EffectFailure } from '../../platform/events/consumers/effect-failure.js';
import type { ExportPage } from './export-dataset.js';
import type { ExportTable } from './export-table.js';
import { writeXlsx } from './xlsx-writer.js';

export const CONTENT_TYPES: Readonly<Record<ExportFormat, string>> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export interface ExportFileRequest {
  readonly table: ExportTable;
  readonly format: ExportFormat;
  readonly locale: ExportLocale;
  readonly projectName: string;
  readonly companyName: string;
  readonly personName: string;
  /** `YYYY-MM-DD` in the UAE. */
  readonly generatedOn: string;
  readonly createdAt: Date;
  readonly correlationId: string;
  readonly signal: AbortSignal;
  /** The dataset's own page, which a PDF is made of instead of the table. */
  readonly page?: ExportPage | undefined;
}

function bundleOf(request: ExportFileRequest) {
  const { table, locale, page, projectName, companyName, personName, generatedOn } = request;
  const theme = { organisation: fittedLine(companyName) };
  if (page !== undefined) {
    const data = page.data({ projectName, companyName: theme.organisation, generatedOn });
    return page.template.compose({ locale, theme, data });
  }
  return tableExportV1.compose({
    locale,
    theme,
    data: {
      title: table.title,
      projectName,
      generatedOn,
      generatedBy: personName,
      columns: table.columns,
      rows: table.rows.map((row) => row.map((cell) => (cell === null ? null : String(cell)))),
    },
  });
}

async function writePdf(
  renderer: Pick<DocumentRenderer, 'render'>,
  request: ExportFileRequest,
): Promise<Uint8Array> {
  const { createdAt, correlationId, signal } = request;
  try {
    const bundle = bundleOf(request);
    return (await renderer.render({ bundle, createdAt, correlationId, signal })).pdf;
  } catch (error) {
    if (error instanceof TemplateInputError) {
      throw new EffectFailure('DOCGEN_INPUT_INVALID', { retryable: false, cause: error });
    }
    // Where the content failed, never the text.
    if (error instanceof DocumentContentError) {
      throw new EffectFailure(error.code, { retryable: false, cause: error });
    }
    throw error;
  }
}

export function writeExportFile(
  renderer: Pick<DocumentRenderer, 'render'>,
  request: ExportFileRequest,
): Promise<Uint8Array> {
  return request.format === 'pdf'
    ? writePdf(renderer, request)
    : writeXlsx(request.table, request.locale);
}
