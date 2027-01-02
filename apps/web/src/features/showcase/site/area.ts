/** The site: programme, progress, daily reports, plant and weather, from the example data. */
import { ClipboardCheckIcon } from '../../../components/ui/icons';
import { defineArea } from '../define-area';

export const area = defineArea({
  id: 'site',
  order: 60,
  moduleId: 'progress',
  icon: ClipboardCheckIcon,
  title: { en: 'Site', ar: 'الموقع' },
  pages: [
    {
      slug: 'programme',
      icon: 'gantt',
      title: { en: 'Programme', ar: 'البرنامج الزمني' },
      load: () => import('./programme-page').then((m) => m.ProgrammePage),
    },
    {
      slug: 'progress',
      icon: 'chart',
      title: { en: 'Progress by floor', ar: 'التقدم حسب الطابق' },
      load: () => import('./progress-page').then((m) => m.ProgressPage),
    },
    {
      slug: 'reports',
      icon: 'diary',
      title: { en: 'Daily reports', ar: 'التقارير اليومية' },
      load: () => import('./reports-page').then((m) => m.ReportsPage),
    },
    {
      slug: 'plant',
      icon: 'crane',
      title: { en: 'Plant and equipment', ar: 'المعدات' },
      load: () => import('./plant-page').then((m) => m.PlantPage),
    },
    {
      slug: 'weather',
      icon: 'weather',
      title: { en: 'Weather', ar: 'الطقس' },
      load: () => import('./weather-page').then((m) => m.WeatherPage),
    },
  ],
});
