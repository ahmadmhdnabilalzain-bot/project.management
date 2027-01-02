/** The bytes of an export in either format, from one table. */
import type { ExportFormat, ExportLocale } from '@pm/contracts';
import { fittedLine, tableExportV1, TemplateInputError } from '@pm/doc-templates';
import {
  DocumentContentError,
  type DocumentRenderer,
} from '../../platform/documents/renderer/index.js';
import { EffectFailure } from '../../platform/events/consumers/effect-failure.js';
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
}

async function writePdf(
  renderer: Pick<DocumentRenderer, 'render'>,
  request: ExportFileRequest,
): Promise<Uint8Array> {
  const { table, locale, createdAt, correlationId, signal } = request;
  try {
    const bundle = tableExportV1.compose({
      locale,
      theme: { organisation: fittedLine(request.companyName) },
      data: {
        title: table.title,
        projectName: request.projectName,
        generatedOn: request.generatedOn,
        generatedBy: request.personName,
        // The page template knows no share; a dataset that has one offers XLSX only.
        columns: table.columns.map(({ header, kind }) => ({
          header,
          kind: kind === 'percent' ? 'integer' : kind,
        })),
        rows: table.rows.map((row) => row.map((cell) => (cell === null ? null : String(cell)))),
      },
    });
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
