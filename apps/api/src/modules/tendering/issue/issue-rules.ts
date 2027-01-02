import type { Tender } from '../tendering.model.js';

/** What the draft holds, counted. */
export interface PackageContents {
  readonly documents: number;
  readonly criteria: number;
  /** The criteria that are scored, not passed or failed, and what the weights of all add up to. */
  readonly scoredCriteria: number;
  readonly criteriaWeightPct: number;
  readonly boqItems: number;
  readonly invitations: number;
  /** Invitations to a company that has since been removed from the installation. */
  readonly removedInvitations: number;
}

/**
 * What a draft still lacks before it may be issued (design 5.1), as field names. Pure: the clock is
 * the database's, passed in.
 */
export function issueGaps(tender: Tender, contents: PackageContents, now: Date): readonly string[] {
  const weighted = tender.evaluationMethod === 'weighted';
  const gaps: [string, boolean][] = [
    ['items', contents.documents === 0],
    ['criteria', contents.criteria === 0],
    // A main contractor's own tender may be priced as one lump; the owner's tenders carry a bill.
    ['boqItems', contents.boqItems === 0 && tender.kind !== 'subcontract'],
    // A package of pass or fail criteria alone weighs nothing.
    ['criteriaWeights', contents.scoredCriteria > 0 && contents.criteriaWeightPct !== 100],
    ['invitations', contents.invitations === 0],
    ['removedInvitations', contents.removedInvitations > 0],
    ['bidDeadline', tender.bidDeadline === null || tender.bidDeadline <= now],
    ['bidValidityDays', tender.bidValidityDays === null],
    ['weightTechnicalPct', weighted && tender.weightTechnicalPct === null],
    ['bidSecurityPct', tender.bidSecurityRequired && tender.bidSecurityPct === null],
  ];
  return gaps.filter(([, missing]) => missing).map(([field]) => field);
}
