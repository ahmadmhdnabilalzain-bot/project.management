import { item, text, type Text } from './checklist-parts.js';
import type { ShippedForm } from './system-checklists.js';

/**
 * The checklists that belong to an inspection request (design forms-builder §2.3, 04 R-52). The
 * inspection keeps the answers as its own rows (design 04 Q-4), so a document here only says what
 * is asked. A host writes a list of its own for one discipline under `quality.wir.<discipline>`.
 */
export const GENERAL_WIR_KEY = 'quality.wir.general';
/** The product's own list has its own key, which leaves the general one for the host to write. */
export const DEFAULT_WIR_KEY = 'quality.wir.default';

const mandatory = (key: string, label: Text) => item(key, label);

const general = {
  schema: 1,
  key: DEFAULT_WIR_KEY,
  title: text(['Work inspection checklist', 'قائمة فحص الأعمال']),
  kind: 'checklist',
  bind: { mode: 'embedded', host: 'wir', slots: ['requester', 'inspector'] },
  audience: { parties: ['contractor'] },
  sections: [
    {
      key: 'checks',
      title: text(['Checks', 'بنود الفحص']),
      fields: [
        mandatory('approved_drawings', [
          'The work follows the approved drawings',
          'العمل مطابق للمخططات المعتمدة',
        ]),
        mandatory('approved_materials', [
          'The materials are the approved ones',
          'المواد هي المواد المعتمدة',
        ]),
        mandatory('area_ready', [
          'The area is clean, safe and reachable',
          'الموقع نظيف وآمن ويمكن الوصول إليه',
        ]),
        {
          ...item('remarks', [
            'Anything else the inspector should look at',
            'أي أمر آخر ينبغي للمفتش النظر فيه',
          ]),
          required: false,
        },
      ],
    },
  ],
};

export const INSPECTION_CHECKLISTS = [
  { seedVersion: 1, document: general },
] as const satisfies readonly ShippedForm[];
