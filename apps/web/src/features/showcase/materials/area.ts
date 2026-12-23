import { ClipboardCheckIcon } from '../../../components/ui/icons';
import { defineArea } from '../define-area';

/** Long-lead items whose sample is in the gallery. */
const LONG_LEAD_SAMPLES = [
  ['mat-043', 'Main LV panel boards', 'لوحات التوزيع الرئيسية'],
  ['mat-029', 'Unitised facade units', 'وحدات الواجهة المسبقة الصنع'],
  ['mat-045', 'Fresh air handling units', 'وحدات الهواء النقي'],
] as const;

export const area = defineArea({
  id: 'materials',
  order: 50,
  moduleId: 'site',
  icon: ClipboardCheckIcon,
  title: { en: 'Materials', ar: 'المواد' },
  pages: [
    {
      slug: 'samples',
      icon: 'swatch',
      title: { en: 'Samples', ar: 'العينات' },
      load: () => import('./pages').then((m) => m.Samples),
    },
    {
      slug: 'register',
      icon: 'list',
      title: { en: 'Material register', ar: 'سجل المواد' },
      load: () => import('./pages').then((m) => m.MaterialRegister),
    },
    {
      slug: 'deliveries',
      icon: 'truck',
      title: { en: 'Deliveries', ar: 'التوريدات' },
      load: () => import('./pages').then((m) => m.Deliveries),
    },
    {
      slug: 'stock',
      icon: 'boxes',
      title: { en: 'Stock on site', ar: 'مخزون الموقع' },
      load: () => import('./pages').then((m) => m.Stock),
    },
    {
      slug: 'long-lead',
      icon: 'hourglass',
      title: { en: 'Long-lead items', ar: 'بنود طويلة التوريد' },
      load: () => import('./pages').then((m) => m.LongLead),
    },
  ],
  // Every side may see these samples: each of them is approved.
  links: () =>
    Promise.resolve(
      LONG_LEAD_SAMPLES.map(([sample, en, ar]) => ({
        from: {
          ref: `materials/samples/${sample}`,
          title: { en: `Sample: ${en}`, ar: `عينة: ${ar}` },
        },
        to: {
          ref: 'materials/long-lead',
          title: { en: `Long lead: ${en}`, ar: `طويل التوريد: ${ar}` },
        },
      })),
    ),
});
