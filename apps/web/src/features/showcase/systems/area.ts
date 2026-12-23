import { ClipboardCheckIcon } from '../../../components/ui/icons';
import { defineArea } from '../define-area';

/** Long-lead materials whose approved sample stands for a system here. */
const SAMPLES = [
  ['sys-mdb', 'mat-043', 'Main distribution boards', 'لوحات التوزيع الرئيسية'],
  ['sys-facade', 'mat-029', 'Curtain walling', 'الحوائط الستارية'],
  ['sys-ahu', 'mat-045', 'Air handling units', 'وحدات مناولة الهواء'],
] as const;

export const area = defineArea({
  id: 'systems',
  order: 10,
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
      SAMPLES.map(([system, sample, en, ar]) => ({
        from: {
          ref: `systems/systems/${system}`,
          title: { en: `Specified and submitted: ${en}`, ar: `المواصفات والمقدَّم: ${ar}` },
        },
        to: {
          ref: `materials/samples/${sample}`,
          title: { en: `Sample: ${en}`, ar: `عينة: ${ar}` },
        },
      })),
    ),
});
