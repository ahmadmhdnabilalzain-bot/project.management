import { MoneyIcon } from './money-icon';
import { defineArea } from '../define-area';

const isProjectParty = (side: string) => side !== 'other';

export const area = defineArea({
  id: 'money',
  order: 80,
  moduleId: 'contracts',
  icon: MoneyIcon,
  title: { en: 'Money', ar: 'المالية' },
  pages: [
    {
      slug: 'claims',
      title: { en: 'Payment claims', ar: 'مطالبات الدفع' },
      isFor: (viewer) => isProjectParty(viewer.side),
      load: () => import('./claims-page').then((m) => m.ClaimsPage),
    },
    {
      slug: 'variations',
      title: { en: 'Variations', ar: 'أوامر التغيير' },
      isFor: (viewer) => isProjectParty(viewer.side),
      load: () => import('./variations-page').then((m) => m.VariationsPage),
    },
    {
      slug: 'budget',
      title: { en: 'Budget and cash flow', ar: 'الميزانية والتدفق النقدي' },
      isFor: (viewer) => viewer.side === 'contractor',
      load: () => import('./budget-page').then((m) => m.BudgetPage),
    },
    {
      slug: 'subcontracts',
      title: { en: 'Subcontracts', ar: 'عقود الباطن' },
      isFor: (viewer) => viewer.side === 'contractor',
      load: () => import('./subcontracts-page').then((m) => m.SubcontractsPage),
    },
    {
      slug: 'orders',
      title: { en: 'Purchase orders and invoices', ar: 'أوامر الشراء والفواتير' },
      isFor: (viewer) => viewer.side === 'contractor',
      load: () => import('./orders-page').then((m) => m.OrdersPage),
    },
    {
      slug: 'bonds',
      title: { en: 'Bonds and insurance', ar: 'الضمانات والتأمين' },
      isFor: (viewer) => viewer.side === 'contractor' || viewer.partyType === 'developer',
      load: () => import('./bonds-page').then((m) => m.BondsPage),
    },
  ],
  links: (viewer) => import('./links').then((m) => m.moneyLinks(viewer)),
});
