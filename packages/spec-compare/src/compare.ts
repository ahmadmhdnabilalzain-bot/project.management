import { SpecCompareError } from './errors.js';
import { fromNumber, order, times } from './fraction.js';
import { inCommonUnit } from './units.js';
import type {
  ClauseResult,
  Comparison,
  JudgeReason,
  MakerStanding,
  Offer,
  OfferedValue,
  Requirement,
  Specification,
  Summary,
  VendorList,
  Verdict,
} from './types.js';

interface Outcome {
  readonly verdict: Verdict;
  readonly reason?: JudgeReason;
}

const judge = (reason: JudgeReason): Outcome => ({ verdict: 'judge', reason });
const met = (yes: boolean): Outcome => ({ verdict: yes ? 'complies' : 'deviates' });

/** Case, spacing and the BS prefix of a European standard do not make another thing. */
function canonical(text: string): string {
  return text.trim().replaceAll(/\s+/g, ' ').toUpperCase();
}

function canonicalStandard(standard: string): string {
  return canonical(standard).replace(/^BS EN /, 'EN ');
}

function isStated(value: OfferedValue | undefined): value is OfferedValue {
  if (value === undefined) return false;
  return (
    value.number !== undefined ||
    value.yes !== undefined ||
    (value.text ?? '').trim() !== '' ||
    (value.standards ?? []).length > 0
  );
}

function assertUsable(requirement: Requirement): void {
  const fault = (what: string): never => {
    throw new SpecCompareError(`clause ${requirement.clause}: ${what}`);
  };
  switch (requirement.kind) {
    case 'between':
      if (order(fromNumber(requirement.min), fromNumber(requirement.max)) > 0) {
        fault('the range is upside down');
      }
      break;
    case 'at_least':
    case 'at_most':
    case 'equal':
      fromNumber(requirement.value);
      break;
    case 'one_of':
      if (requirement.options.length === 0) fault('the list of options is empty');
      break;
    case 'standard':
      if (requirement.standards.length === 0) fault('no standard is named');
      break;
    default:
      break;
  }
}

type NumberRequirement = Extract<Requirement, { unit: string }>;

function compareNumber(requirement: NumberRequirement, offered: OfferedValue): Outcome {
  if (offered.number === undefined) return judge('wrong_value_type');
  const common = inCommonUnit(offered.number, offered.unit ?? '', requirement.unit);
  if (common === undefined) return judge('unit_not_comparable');
  const against = (limit: number): number =>
    order(common.offered, times(fromNumber(limit), common.scale));

  if (requirement.kind === 'between') {
    return met(against(requirement.min) >= 0 && against(requirement.max) <= 0);
  }
  const side = against(requirement.value);
  if (side === 0) return { verdict: 'complies' };
  if (requirement.kind === 'at_least' && side > 0) return { verdict: 'better' };
  if (requirement.kind === 'at_most' && side < 0) return { verdict: 'better' };
  return { verdict: 'deviates' };
}

function compareStandards(
  requirement: Extract<Requirement, { kind: 'standard' }>,
  offered: OfferedValue,
): Outcome {
  const named = offered.standards ?? [];
  if (named.length === 0) return judge('wrong_value_type');
  const have = new Set(named.map(canonicalStandard));
  const found = requirement.standards.filter((s) => have.has(canonicalStandard(s))).length;
  const enough = requirement.match === 'all' ? found === requirement.standards.length : found > 0;
  if (enough) return { verdict: 'complies' };
  return offered.claimsEquivalence === true
    ? judge('equivalence_claimed')
    : { verdict: 'deviates' };
}

function compareClause(requirement: Requirement, offered: OfferedValue): Outcome {
  switch (requirement.kind) {
    case 'judged':
      return judge('text_requirement');
    case 'standard':
      return compareStandards(requirement, offered);
    case 'yes_no':
      if (offered.yes === undefined) return judge('wrong_value_type');
      return met(offered.yes === requirement.expected);
    case 'one_of': {
      if (offered.text === undefined) return judge('wrong_value_type');
      const value = canonical(offered.text);
      if (requirement.options.some((option) => canonical(option) === value)) {
        return { verdict: 'complies' };
      }
      return offered.claimsEquivalence === true
        ? judge('equivalence_claimed')
        : { verdict: 'deviates' };
    }
    default:
      return compareNumber(requirement, offered);
  }
}

export function makerStanding(vendorList: VendorList, maker: string | undefined): MakerStanding {
  if (maker === undefined || maker.trim() === '') return 'not_stated';
  const name = canonical(maker);
  if (vendorList.makers.some((listed) => canonical(listed) === name)) return 'listed';
  return vendorList.orEqual ? 'equal_proposed' : 'not_listed';
}

function summarise(clauses: readonly ClauseResult[]): Summary {
  const count = (verdict: Verdict): number => clauses.filter((c) => c.verdict === verdict).length;
  return {
    total: clauses.length,
    complies: count('complies'),
    better: count('better'),
    deviates: count('deviates'),
    missing: count('missing'),
    judge: count('judge'),
    mandatoryOpen: clauses.filter(
      (c) => c.requirement.mandatory && (c.verdict === 'deviates' || c.verdict === 'missing'),
    ).length,
  };
}

/** One result for each clause of the specification, in its order. */
export function compareOffer(specification: Specification, offer: Offer): Comparison {
  const seen = new Set<string>();
  const clauses = specification.requirements.map((requirement): ClauseResult => {
    if (seen.has(requirement.clause)) {
      throw new SpecCompareError(`clause ${requirement.clause} is listed twice`);
    }
    seen.add(requirement.clause);
    assertUsable(requirement);
    const offered = Object.hasOwn(offer.values, requirement.clause)
      ? offer.values[requirement.clause]
      : undefined;
    if (!isStated(offered)) return { requirement, offered, verdict: 'missing' };
    return { requirement, offered, ...compareClause(requirement, offered) };
  });
  return {
    clauses,
    maker: makerStanding(specification.vendorList, offer.maker),
    summary: summarise(clauses),
    unrequested: Object.keys(offer.values).filter((clause) => !seen.has(clause)),
  };
}

const ATTENTION: Record<Verdict, number> = {
  deviates: 0,
  missing: 1,
  judge: 2,
  better: 3,
  complies: 4,
};

/** Deviations first, then what is missing and what needs a person. Order within a group is kept. */
export function byAttention(clauses: readonly ClauseResult[]): ClauseResult[] {
  return [...clauses].sort((a, b) => ATTENTION[a.verdict] - ATTENTION[b.verdict]);
}
