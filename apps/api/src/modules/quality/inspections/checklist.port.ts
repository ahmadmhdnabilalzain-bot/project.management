import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface ChecklistTemplateItem {
  readonly itemKey: string;
  readonly textEn: string;
  readonly textAr: string;
  readonly mandatory: boolean;
}

/**
 * Where a request's checklist comes from (design 04 §2.4, R-52: without a plan point, the
 * discipline's generic list). The forms builder hosts it from M18-5a; until then the list below.
 * The abstract class is the injection token.
 */
export abstract class InspectionChecklists {
  abstract genericFor(
    tx: TenantTransaction,
    projectId: string,
    disciplineCode: string,
  ): Promise<readonly ChecklistTemplateItem[]>;
}

export class BuiltInChecklists extends InspectionChecklists {
  genericFor(): Promise<readonly ChecklistTemplateItem[]> {
    return Promise.resolve([
      {
        itemKey: 'approved_drawings',
        textEn: 'The work follows the approved drawings',
        textAr: 'العمل مطابق للمخططات المعتمدة',
        mandatory: true,
      },
      {
        itemKey: 'approved_materials',
        textEn: 'The materials are the approved ones',
        textAr: 'المواد هي المواد المعتمدة',
        mandatory: true,
      },
      {
        itemKey: 'area_ready',
        textEn: 'The area is clean, safe and reachable',
        textAr: 'الموقع نظيف وآمن ويمكن الوصول إليه',
        mandatory: true,
      },
      {
        itemKey: 'remarks',
        textEn: 'Anything else the inspector should look at',
        textAr: 'أي أمر آخر ينبغي للمفتش النظر فيه',
        mandatory: false,
      },
    ]);
  }
}
