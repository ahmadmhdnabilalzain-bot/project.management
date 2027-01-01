import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface ChecklistTemplateItem {
  readonly itemKey: string;
  readonly textEn: string;
  readonly textAr: string;
  readonly mandatory: boolean;
}

export interface ChecklistTemplate {
  /** The published form version the list was read from; none where nothing is seeded. */
  readonly versionId: string | null;
  readonly items: readonly ChecklistTemplateItem[];
}

/**
 * Where a request's checklist comes from (design 04 §2.4, R-52: without a plan point, the
 * discipline's generic list). The forms module reads it from the published form templates (`InspectionFormChecklists`).
 * The abstract class is the injection token.
 */
export abstract class InspectionChecklists {
  abstract genericFor(
    tx: TenantTransaction,
    projectId: string,
    disciplineCode: string,
  ): Promise<ChecklistTemplate>;
}
