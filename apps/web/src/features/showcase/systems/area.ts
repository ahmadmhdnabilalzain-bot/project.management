import { ClipboardCheckIcon } from '../../../components/ui/icons';
import { defineArea } from '../define-area';

/** The systems, and the records other areas hold about them: `[system, record, what it is]`. */
const RECORDS = [
  ['mdb', 'materials/samples/mat-050', 'Main distribution boards', 'لوحات التوزيع الرئيسية'],
  ['facade', 'materials/samples/mat-029', 'Windows and glazed bays', 'النوافذ والواجهات الزجاجية'],
  ['ahu', 'materials/samples/mat-045', 'Air handling units', 'وحدات مناولة الهواء'],
  ['lighting', 'materials/samples/smp-003', 'LED downlight', 'كشاف LED غائر'],
  ['sanitary', 'materials/samples/smp-002', 'WC and basin set', 'طقم المرحاض والمغسلة'],
  ['sanitary', 'materials/samples/smp-004', 'Basin mixer', 'خلاط المغسلة'],
  ['finishes', 'materials/samples/smp-001', 'Floor tile', 'بلاط الأرضيات'],
  ['finishes', 'materials/samples/smp-005', 'Wall tile', 'بلاط الجدران'],
  ['waterproofing', 'quality-safety/inspections/wir-203', 'Work inspection', 'فحص الأعمال'],
  ['ceilings', 'quality-safety/inspections/wir-204', 'Work inspection', 'فحص الأعمال'],
  [
    'chilled-water',
    'quality-safety/material-inspections/mir-301',
    'Material inspection',
    'فحص المواد',
  ],
  ['doors', 'quality-safety/material-inspections/mir-302', 'Material inspection', 'فحص المواد'],
  ['fire-alarm', 'communication/rfis/rfi-006', 'Request for information', 'طلب معلومات'],
  ['cctv', 'communication/rfis/rfi-002', 'Request for information', 'طلب معلومات'],
  ['ductwork', 'communication/rfis/rfi-001', 'Request for information', 'طلب معلومات'],
  ['facade', 'communication/rfis/rfi-005', 'Request for information', 'طلب معلومات'],
] as const;

export const area = defineArea({
  id: 'systems',
  order: 15,
  moduleId: 'document-control',
  icon: ClipboardCheckIcon,
  title: { en: 'Specified and submitted', ar: 'المواصفات والمقدَّم' },
  pages: [
    {
      slug: 'systems',
      title: { en: 'Systems', ar: 'الأنظمة' },
      load: () => import('./pages').then((m) => m.Systems),
    },
  ],
  links: () =>
    Promise.resolve(
      RECORDS.map(([system, record, en, ar]) => ({
        from: {
          ref: `systems/systems/sys-${system}`,
          title: { en: `Specified and submitted: ${en}`, ar: `المواصفات والمقدَّم: ${ar}` },
        },
        to: { ref: record, title: { en, ar } },
      })),
    ),
});
