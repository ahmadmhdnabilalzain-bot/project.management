/**
 * What one party is given of the project's stages. Everything a page shows comes out of this, so
 * what a party may not see never reaches its page (L-049, L-062).
 */
import type { Viewer } from '../viewer';
import type { StagesData, Tender } from './model';

/**
 * `evaluation`: the client side and the consultant who ran the tender. `awarded`: the company that
 * won it. `outcome`: everybody else, who learns who was appointed and when.
 */
export type TenderAccess = 'evaluation' | 'awarded' | 'outcome';

export function accessOf(viewer: Viewer, tender: Tender): TenderAccess {
  if (viewer.side === 'client') return 'evaluation';
  if (viewer.side === 'consultant' && viewer.companyId === tender.run_by_company) {
    return 'evaluation';
  }
  if (viewer.side === 'contractor' && viewer.companyId === tender.award.company) return 'awarded';
  return 'outcome';
}

export function viewOf(data: StagesData, tender: Tender, viewer: Viewer) {
  const access = accessOf(viewer, tender);
  const evaluates = access === 'evaluation';
  const takesPart = access !== 'outcome';
  const winner = tender.bidders.find((bid) => bid.id === tender.award.bidder);
  return {
    access,
    stages: data.stages,
    design: data.design,
    specifications: data.specifications,
    construction: data.construction,
    /** The developer's own estimate: the client side alone. */
    estimate: viewer.side === 'client' ? data.estimate : null,
    tender: {
      title: tender.title,
      runBy: tender.run_by_company,
      issuedDate: tender.issued_date,
      deadlineDate: tender.bid_deadline_date,
      openedDate: tender.bids_opened_date,
      addenda: tender.addenda,
      documents: data.tender.documents,
      // Questions went to every bidder without saying who asked.
      clarifications: takesPart ? data.tender.clarifications : [],
      award: {
        winner: winner?.name ?? tender.award.company,
        date: tender.award.date,
        approvedDate: tender.owner_decision.date,
        price: takesPart ? tender.award.price_aed : null,
      },
      evaluation: evaluates
        ? {
            invited: data.tender.invited,
            opening: data.tender.opening,
            bidders: tender.bidders,
            criteria: data.tender.criteria,
            bill: data.tender.bill,
            weights: {
              technical: tender.technical_weight,
              commercial: tender.commercial_weight,
            },
            recommendation: tender.recommendation,
          }
        : null,
    },
    contractSet: takesPart ? data.contract_set : [],
  };
}
export type StagesView = ReturnType<typeof viewOf>;
