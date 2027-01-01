/**
 * What one party is given of the project's stages (L-049, L-062). `filesFor` says which of the
 * guarded files a viewer's page may load at all, and `viewOf` builds the page from them: a figure
 * a party may not see is in neither its download nor its page.
 */
import type { Viewer } from '../viewer';
import type { Estimate, EvaluationData, StagesData } from './model';

/**
 * `evaluation`: the client side and the consultant who ran the tender. `awarded`: the company that
 * won it. `outcome`: everybody else, who learns who was appointed and when.
 */
export type TenderAccess = 'evaluation' | 'awarded' | 'outcome';

export interface Guarded {
  readonly price?: number | undefined;
  readonly evaluation?: EvaluationData | undefined;
  readonly estimate?: Estimate | undefined;
}

type Award = Pick<StagesData['award'], 'run_by_company' | 'winner_company'>;

export function accessOf(viewer: Viewer, award: Award): TenderAccess {
  if (viewer.side === 'client') return 'evaluation';
  if (viewer.side === 'consultant' && viewer.companyId === award.run_by_company) {
    return 'evaluation';
  }
  if (viewer.side === 'contractor' && viewer.companyId === award.winner_company) return 'awarded';
  return 'outcome';
}

export function filesFor(viewer: Viewer, award: Award) {
  const access = accessOf(viewer, award);
  return {
    price: access !== 'outcome',
    evaluation: access === 'evaluation',
    /** The developer's own estimate: the client side alone. */
    estimate: viewer.side === 'client',
  };
}

export function viewOf(data: StagesData, viewer: Viewer, guarded: Guarded) {
  const access = accessOf(viewer, data.award);
  const may = filesFor(viewer, data.award);
  // Every consultant reviews what is submitted against the contract set; prices stay with `may`.
  const worksFromContract = access !== 'outcome' || viewer.side === 'consultant';
  return {
    access,
    stages: data.stages,
    design: data.design,
    construction: data.construction,
    estimate: (may.estimate ? guarded.estimate : undefined) ?? null,
    tender: {
      title: data.award.title,
      titleAr: data.award.title_ar,
      issuedDate: data.award.issued_date,
      deadlineDate: data.award.deadline_date,
      openedDate: data.award.opened_date,
      addenda: data.award.addenda,
      documents: data.documents,
      // Questions went to every bidder without saying who asked.
      clarifications: worksFromContract ? data.clarifications : [],
      award: {
        winner: data.award.winner,
        date: data.award.award_date,
        approvedDate: data.award.approved_date,
        price: (may.price ? guarded.price : undefined) ?? null,
      },
      evaluation: (may.evaluation ? guarded.evaluation : undefined) ?? null,
    },
    contractSet: worksFromContract ? data.contract_set : [],
  };
}
export type StagesView = ReturnType<typeof viewOf>;
