/** The project from design to handover, and the tender between them. */
import { SheetIcon } from '../../../components/ui/icons';
import { defineArea } from '../define-area';

export const area = defineArea({
  id: 'stages',
  order: 10,
  moduleId: 'contracts',
  icon: SheetIcon,
  title: { en: 'Project stages', ar: 'مراحل المشروع' },
  pages: [
    {
      slug: 'overview',
      icon: 'overview',
      title: { en: 'From design to handover', ar: 'من التصميم إلى التسليم' },
      load: () => import('./pages').then((m) => m.overview),
    },
    {
      slug: 'design',
      icon: 'design',
      title: { en: 'Design', ar: 'التصميم' },
      load: () => import('./pages').then((m) => m.design),
    },
    {
      slug: 'tender',
      icon: 'tender',
      title: { en: 'Tender and award', ar: 'المناقصة والترسية' },
      load: () => import('./pages').then((m) => m.tender),
    },
  ],
});
