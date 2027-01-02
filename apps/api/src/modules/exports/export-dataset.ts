/**
 * What a module gives so that one of its lists can be exported. It answers with the same code its
 * screen is answered with, so a file never holds more than the person may see (ADR-0017 D7).
 */
import type { ExportDatasetId, ExportLocale, ProductModuleId } from '@pm/contracts';
import type { DocumentTemplate } from '@pm/doc-templates';
import type { Principal } from '@pm/policy';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { ExportTable } from './export-table.js';

/** The person's seat on the project, as the sign-in builds it: nothing else may stand for it. */
export interface ExportSeat {
  readonly principal: Principal;
  readonly scope: RequestScope & { readonly participantId: string };
  readonly projectId: string;
}

export type ExportFilters = Readonly<Record<string, string>>;

export interface ExportRead {
  readonly filters: ExportFilters;
  readonly locale: ExportLocale;
  readonly limit: number;
}

export interface ExportRows {
  readonly table: ExportTable;
  /** The list has more than `limit` rows: a file that silently leaves some out is not made. */
  readonly truncated: boolean;
  /**
   * For what reads as a document of its own rather than a list: how its PDF looks. Without it the
   * PDF is the table.
   */
  readonly page?: ExportPage;
}

/** What the file is headed with, known only to the worker that makes it. */
export interface ExportHeading {
  readonly projectName: string;
  readonly companyName: string;
  /** `YYYY-MM-DD` in the UAE. */
  readonly generatedOn: string;
}

export interface ExportPage {
  readonly template: DocumentTemplate;
  data(heading: ExportHeading): unknown;
}

export interface ExportDataset {
  readonly id: ExportDatasetId;
  readonly module: ProductModuleId;
  /** `422` unless these are filters of the list. Asked before a job is made. */
  checkFilters(filters: ExportFilters): void;
  /** Refuses as the screen's route refuses. */
  authorise(seat: ExportSeat): Promise<void>;
  read(seat: ExportSeat, request: ExportRead): Promise<ExportRows>;
}

/** One for every id of the contract, so that a route never accepts a list nobody can read. */
export type ExportDatasets = Readonly<Record<ExportDatasetId, ExportDataset>>;

export const EXPORT_DATASET_WIRING = Symbol('EXPORT_DATASET_WIRING');
