/** Quality and safety of the showcase: inspections, non-conformities, permits and the rest. */
import { ClipboardCheckIcon } from '../../../components/ui/icons';
import { defineArea, type PageProps } from '../define-area';
import type { ComponentType } from 'react';
import type * as PageModule from './pages';

type Pages = typeof PageModule;

/** One chunk for the words and the shared parts; each page's screen is in it. */
const page =
  (name: keyof Pages): (() => Promise<ComponentType<PageProps>>) =>
  () =>
    import('./pages').then((module) => module[name]);

export const area = defineArea({
  id: 'quality-safety',
  order: 40,
  moduleId: 'quality',
  replaces: 'quality',
  icon: ClipboardCheckIcon,
  title: { en: 'Quality and safety', ar: 'الجودة والسلامة' },
  pages: [
    {
      slug: 'quality',
      icon: 'rosette',
      title: { en: 'Quality overview', ar: 'نظرة على الجودة' },
      load: page('QualityOverview'),
    },
    {
      slug: 'inspections',
      icon: 'inspect',
      title: { en: 'Work inspections', ar: 'فحوصات الأعمال' },
      load: page('WorkInspections'),
    },
    {
      slug: 'material-inspections',
      icon: 'flask',
      title: { en: 'Material inspections', ar: 'فحوصات المواد' },
      load: page('MaterialInspections'),
    },
    {
      slug: 'ncrs',
      icon: 'flag',
      title: { en: 'Non-conformities', ar: 'عدم المطابقة' },
      load: page('Ncrs'),
    },
    {
      slug: 'cubes',
      icon: 'cube',
      title: { en: 'Concrete cubes', ar: 'مكعبات الخرسانة' },
      load: page('Cubes'),
    },
    {
      slug: 'snags',
      icon: 'pin',
      title: { en: 'Snags', ar: 'ملاحظات التسليم' },
      load: page('Snags'),
    },
    {
      slug: 'safety',
      icon: 'cross',
      title: { en: 'Safety overview', ar: 'نظرة على السلامة' },
      load: page('SafetyOverview'),
    },
    {
      slug: 'permits',
      icon: 'permit',
      title: { en: 'Permits to work', ar: 'تصاريح العمل' },
      load: page('Permits'),
    },
    {
      slug: 'talks',
      icon: 'megaphone',
      title: { en: 'Toolbox talks', ar: 'اجتماعات السلامة' },
      load: page('Talks'),
    },
    {
      slug: 'observations',
      icon: 'eye',
      title: { en: 'Observations', ar: 'ملاحظات السلامة' },
      load: page('Observations'),
    },
    {
      slug: 'incidents',
      icon: 'triangle',
      title: { en: 'Incidents', ar: 'الحوادث' },
      load: page('Incidents'),
    },
    {
      slug: 'emergency',
      icon: 'phone',
      title: { en: 'Emergency contacts', ar: 'أرقام الطوارئ' },
      load: page('Emergency'),
    },
  ],
  links: () => import('./links').then((module) => module.links()),
});
