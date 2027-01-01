/** A whole area in one file: the folder is its address, and `area` is all the showcase reads. */
import { SheetIcon } from '../../../components/ui/icons';
import { defineArea } from '../define-area';

export const area = defineArea({
  id: '_example',
  order: 999,
  moduleId: 'attendance',
  icon: SheetIcon,
  title: { en: 'Example', ar: 'مثال' },
  pages: [
    {
      slug: 'items',
      title: { en: 'Items', ar: 'البنود' },
      load: () => import('./items-page').then((m) => m.ItemsPage),
    },
    {
      slug: 'costs',
      title: { en: 'Costs', ar: 'التكاليف' },
      isFor: (viewer) => viewer.side === 'contractor',
      load: () => import('./items-page').then((m) => m.ItemsPage),
    },
  ],
  links: (viewer) =>
    Promise.resolve([
      {
        from: {
          ref: '_example/items/999-EX-01',
          title: { en: 'Window sample', ar: 'عينة النافذة' },
        },
        to: {
          ref:
            viewer.side === 'contractor' ? '_example/costs/999-EX-01' : '_example/items/999-EX-02',
          title: { en: 'What it leads to', ar: 'ما يرتبط به' },
        },
      },
    ]),
});
