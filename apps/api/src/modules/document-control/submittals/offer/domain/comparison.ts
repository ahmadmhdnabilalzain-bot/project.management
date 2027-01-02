/** The stored shapes of a requirement and an offer, as `@pm/spec-compare` takes and gives them. */
import type { ComparisonResult, RequirementBody, SaveOffer } from '@pm/contracts';
import {
  compareOffer,
  compareRevisions,
  type ClauseChange,
  type Comparison,
  type Offer,
  type OfferedValue,
  type Specification,
} from '@pm/spec-compare';

/** Raise it when the rules of comparison change, so that a kept result says which gave it. */
export const COMPARISON_RULES_VERSION = 1;

const specificationOf = (body: RequirementBody): Specification => ({
  requirements: body.clauses,
  vendorList: { makers: body.makers.map(({ name }) => name), orEqual: body.orEqual },
});

/** The contract gives an absent field no key, and so does the package. */
const stated = (row: object) =>
  Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== undefined && value !== null),
  );

function offerOf({ maker, model, origin, values }: SaveOffer): Offer {
  return {
    ...stated({ maker, model, origin }),
    values: Object.fromEntries(
      values.map(({ clause, ...value }) => [clause, stated(value) as OfferedValue]),
    ),
  };
}

export const compare = (body: RequirementBody, offer: SaveOffer): Comparison =>
  compareOffer(specificationOf(body), offerOf(offer));

export const resultOf = ({
  clauses,
  maker,
  summary,
  unrequested,
}: Comparison): ComparisonResult => ({
  clauses: clauses.map(({ requirement, verdict, reason }) => ({
    clause: requirement.clause,
    verdict,
    ...(reason === undefined ? {} : { reason }),
  })),
  maker,
  summary: { ...summary },
  unrequested: [...unrequested],
});

export const changesBetween = (
  before: Comparison,
  after: Comparison,
): Pick<ClauseChange, 'clause' | 'change'>[] =>
  compareRevisions(before, after).map(({ clause, change }) => ({ clause, change }));
