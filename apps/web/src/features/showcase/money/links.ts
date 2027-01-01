import type { RecordLink } from '../define-area';
import type { Viewer } from '../viewer';
import { claimViews, contractViews, ownMoney, variationViews } from './access';
import { loadMoney } from './data';

const same = (text: string) => ({ en: text, ar: text });

/** Claims to the variations in them; orders to their invoices, for their own company. */
export async function moneyLinks(viewer: Viewer): Promise<readonly RecordLink[]> {
  const data = await loadMoney(viewer);
  const variationTitle = (id: string) => {
    const found = data.variations.find((variation) => variation.id === id);
    return found
      ? { en: `${found.number} ${found.title}`, ar: `${found.number} ${found.title_ar}` }
      : same(id);
  };
  const { orders, invoices } = ownMoney(viewer, data);
  const underContract = contractViews(viewer, data).flatMap((contract) => {
    const from = {
      ref: `money/contracts/${contract.id}`,
      title: { en: contract.title, ar: contract.title_ar },
    };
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
  // An order placed before its approval, and the variation that waits with it.
  const early = orders
    .filter((order) => order.before_approval)
    .map((order) => ({
      from: {
        ref: `money/orders/${order.id}`,
        title: {
          en: `${order.number} ${order.description}`,
          ar: `${order.number} ${order.description_ar}`,
        },
      },
      to: { ref: 'money/variations/var-002', title: variationTitle('var-002') },
    }));
  return [
    ...early,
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
          title: {
            en: `${order?.number ?? ''} ${order?.description ?? ''}`,
            ar: `${order?.number ?? ''} ${order?.description_ar ?? ''}`,
          },
        },
        to: { ref: `money/orders/${invoice.id}`, title: same(invoice.number) },
      };
    }),
  ];
}
