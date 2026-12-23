import type { RecordLink } from '../define-area';
import type { Viewer } from '../viewer';
import { claimViews, contractViews, ownMoney, variationViews } from './access';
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
  const underContract = contractViews(viewer, data).flatMap((contract) => {
    const from = { ref: `money/contracts/${contract.id}`, title: same(contract.title) };
    const ids = new Set(
      [...data.claims, ...data.variations]
        .filter((record) => record.contract === contract.id)
        .map((record) => record.id),
    );
    return [
      ...claimViews(viewer, data)
        .filter((claim) => ids.has(claim.id))
        .map((claim) => ({
          from,
          to: { ref: `money/claims/${claim.id}`, title: same(claim.number) },
        })),
      ...variationViews(viewer, data)
        .filter((variation) => ids.has(variation.id))
        .map((variation) => ({
          from,
          to: { ref: `money/variations/${variation.id}`, title: variationTitle(variation.id) },
        })),
    ];
  });
  return [
    ...underContract,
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
