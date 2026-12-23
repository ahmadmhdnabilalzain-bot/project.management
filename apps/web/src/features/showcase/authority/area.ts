/** Authority approvals, permits and governmental inspections of the demo showcase. */
import { ClipboardCheckIcon } from '../../../components/ui/icons';
import { defineArea } from '../define-area';

export const area = defineArea({
  id: 'authority',
  order: 30,
  moduleId: 'authority-approvals',
  icon: ClipboardCheckIcon,
  title: { en: 'Authority approvals', ar: 'موافقات الجهات الحكومية' },
  pages: [
    {
      slug: 'board',
      icon: 'board',
      title: { en: 'Approvals by stage', ar: 'الموافقات حسب المرحلة' },
      load: () => import('./pages').then((m) => m.board),
    },
    {
      slug: 'register',
      icon: 'list',
      title: { en: 'Register', ar: 'السجل' },
      load: () => import('./pages').then((m) => m.register),
    },
    {
      slug: 'inspections',
      icon: 'inspect',
      title: { en: 'Inspections', ar: 'الفحوصات' },
      load: () => import('./pages').then((m) => m.inspections),
    },
    {
      slug: 'readiness',
      icon: 'flag',
      title: { en: 'Before handover', ar: 'قبل التسليم' },
      load: () => import('./pages').then((m) => m.readiness),
    },
  ],
  links: () => import('./links').then((m) => m.authorityLinks()),
});
