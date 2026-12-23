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
      slug: 'budget',
      title: { en: 'Budget and payment plan', ar: 'الميزانية وخطة الدفعات' },
      isFor: (viewer) => viewer.partyType === 'developer',
      load: () => import('./budget-page').then((m) => m.BudgetPage),
    },
    {
      slug: 'contracts',
      title: { en: 'Contracts', ar: 'العقود' },
      isFor: (viewer) => isProjectParty(viewer.side),
      load: () => import('./contracts-page').then((m) => m.ContractsPage),
    },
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
      slug: 'bonds',
      title: { en: 'Bonds and insurance', ar: 'الضمانات والتأمين' },
      isFor: (viewer) => viewer.side === 'contractor' || viewer.partyType === 'developer',
      load: () => import('./bonds-page').then((m) => m.BondsPage),
    },
    {
      slug: 'fines',
      title: { en: 'Fines', ar: 'الغرامات' },
      isFor: (viewer) => isProjectParty(viewer.side),
      load: () => import('./fines-page').then((m) => m.FinesPage),
    },
    {
      slug: 'quantities',
      title: { en: 'Quantities', ar: 'الكميات' },
      isFor: (viewer) => isProjectParty(viewer.side),
      load: () => import('./quantities-page').then((m) => m.QuantitiesPage),
    },
    {
      slug: 'costs',
      title: { en: 'Cost and cash flow', ar: 'التكلفة والتدفق النقدي' },
      isFor: (viewer) => viewer.side === 'contractor',
      load: () => import('./costs-page').then((m) => m.CostsPage),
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
  ],
  links: (viewer) => import('./links').then((m) => m.moneyLinks(viewer)),
});
