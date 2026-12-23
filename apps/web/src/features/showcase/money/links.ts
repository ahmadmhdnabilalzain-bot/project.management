import type { RecordLink } from '../define-area';
import type { Viewer } from '../viewer';
import { claimViews, ownMoney } from './access';
import { readMoney } from './data';

const same = (text: string) => ({ en: text, ar: text });

/** Claims to the variations in them; orders to their invoices, for their own company. */
export function moneyLinks(viewer: Viewer): readonly RecordLink[] {
  const data = readMoney();
  const variationTitle = (id: string) => {
    const found = data.variations.find((variation) => variation.id === id);
    return same(found ? `${found.number} ${found.title}` : id);
  };
  const { orders, invoices } = ownMoney(viewer, data);
  return [
    ...claimViews(viewer, data).flatMap((claim) =>
      claim.variations.map((id) => ({
        from: { ref: `money/claims/${claim.id}`, title: same(claim.number) },
        to: { ref: `money/variations/${id}`, title: variationTitle(id) },
      })),
    ),
    ...invoices.map((invoice) => {
      const order = orders.find((each) => each.id === invoice.order);
      return {
        from: {
          ref: `money/orders/${invoice.order}`,
          title: same(`${order?.number ?? ''} ${order?.description ?? ''}`),
        },
        to: { ref: `money/orders/${invoice.id}`, title: same(invoice.number) },
      };
    }),
  ];
}
