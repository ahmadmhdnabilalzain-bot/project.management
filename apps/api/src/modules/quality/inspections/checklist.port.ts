import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InspectionKind } from './inspection.access.js';

export interface ChecklistTemplateItem {
  readonly itemKey: string;
  readonly textEn: string;
  readonly textAr: string;
  readonly mandatory: boolean;
}

const item = (itemKey: string, textEn: string, textAr: string): ChecklistTemplateItem => ({
  itemKey,
  textEn,
  textAr,
  mandatory: true,
});

/** R-11: what the inspector compares with the approval. A `no` on one of these blocks approval. */
const MATCH_ITEMS = [
  item('brand_matches', 'The brand is the approved one', 'العلامة التجارية هي المعتمدة'),
  item('model_matches', 'The model or type is the approved one', 'الطراز أو النوع هو المعتمد'),
  item(
    'batch_matches',
    'The batch or heat number agrees with the papers',
    'رقم الدفعة يطابق المستندات',
  ),
];
export const isMatchItem = (itemKey: string): boolean =>
  MATCH_ITEMS.some((one) => one.itemKey === itemKey);

const MATERIAL_ITEMS: readonly ChecklistTemplateItem[] = [
  ...MATCH_ITEMS,
  item('no_damage', 'The goods arrived undamaged', 'وصلت المواد دون تلف'),
  item('papers', 'The delivery note and certificates are here', 'إذن التسليم والشهادات موجودة'),
];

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
    kind: InspectionKind,
  ): Promise<readonly ChecklistTemplateItem[]>;
}

export class BuiltInChecklists extends InspectionChecklists {
  genericFor(
    _tx: TenantTransaction,
    _projectId: string,
    _disciplineCode: string,
    kind: InspectionKind,
  ): Promise<readonly ChecklistTemplateItem[]> {
    if (kind === 'material') return Promise.resolve(MATERIAL_ITEMS);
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
