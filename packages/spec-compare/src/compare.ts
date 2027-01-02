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

/** Words beside a value that passes may deny or limit it, and only a person can tell. */
function unlessLimited(outcome: Outcome, words: string | undefined): Outcome {
  const passes = outcome.verdict === 'complies' || outcome.verdict === 'better';
  return passes && (words ?? '').trim() !== '' ? judge('qualified') : outcome;
}

/** Arabic-Indic and Persian digits, and the Arabic decimal mark, read as the digits they are. */
function westernDigits(text: string): string {
  return text
    .replaceAll(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replaceAll(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replaceAll('\u066B', '.');
}

/** Case, spacing, the digits used and the BS prefix of a European standard make no other thing. */
function canonical(text: string): string {
  return westernDigits(text).trim().replaceAll(/\s+/g, ' ').toUpperCase();
}

/** `longer` says `shorter` and then more: a year, a part, a type. */
function goesFurther(longer: string, shorter: string): boolean {
  return longer.startsWith(shorter) && /^\s*[-:+/(,;]|^ /.test(longer.slice(shorter.length));
}

const LEGAL_FORM =
  /[\s,]+(L\.?L\.?C\.?|FZ-?LLC|FZE|FZCO|LTD\.?|LIMITED|INC\.?|GMBH|PLC|P\.?J\.?S\.?C\.?|S\.?P\.?A\.?|CO\.?|CORP\.?|ذ\.?م\.?م\.?)$/;

/** The maker's name without the legal form of the company. */
function makerName(name: string): string {
  let rest = canonical(name);
  while (LEGAL_FORM.test(rest)) rest = rest.replace(LEGAL_FORM, '');
  return rest;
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

/** The two digits of an IP rating, as `IP65` or `65`. A digit may be `X`: not tested. */
function ratingDigits(offered: OfferedValue): readonly [string, string] | undefined {
  const written =
    offered.number === undefined
      ? canonical(offered.text ?? '')
      : String(offered.number).padStart(2, '0');
  const found = /^(?:IP ?)?([0-9X])([0-9X])$/.exec(written);
  return found?.[1] === undefined || found[2] === undefined ? undefined : [found[1], found[2]];
}

/**
 * The digits of an IP rating say two separate things, so each is compared with its own. Higher in
 * one and lower in the other is neither better nor worse.
 */
function compareRating(requirement: NumberRequirement, offered: OfferedValue): Outcome {
  if (requirement.kind === 'between') return judge('unit_not_comparable');
  const given = ratingDigits(offered);
  const asked = ratingDigits({ number: requirement.value });
  if (given === undefined || asked === undefined) return judge('wrong_value_type');
  if (given.includes('X')) return judge('qualified');
  const [first, second] = [
    Number(given[0]) - Number(asked[0]),
    Number(given[1]) - Number(asked[1]),
  ];
  if (first === 0 && second === 0) return { verdict: 'complies' };
  if (first >= 0 && second >= 0) {
    return requirement.kind === 'at_least' ? { verdict: 'better' } : judge('rating_mixed');
  }
  if (first <= 0 && second <= 0) {
    return requirement.kind === 'at_most' ? { verdict: 'better' } : { verdict: 'deviates' };
  }
  return judge('rating_mixed');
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
  const near = requirement.standards.some((standard) => {
    const asked = canonicalStandard(standard);
    return (
      !have.has(asked) &&
      [...have].some((given) => goesFurther(given, asked) || goesFurther(asked, given))
    );
  });
  if (near) return judge('qualified');
  return offered.claimsEquivalence === true
    ? judge('equivalence_claimed')
    : { verdict: 'deviates' };
}

function compareClause(requirement: Requirement, offered: OfferedValue): Outcome {
  switch (requirement.kind) {
    case 'judged':
      return judge('text_requirement');
    case 'standard':
      return unlessLimited(compareStandards(requirement, offered), offered.text);
    case 'yes_no':
      if (offered.yes === undefined) return judge('wrong_value_type');
      return unlessLimited(met(offered.yes === requirement.expected), offered.text);
    case 'one_of': {
      if (offered.text === undefined) return judge('wrong_value_type');
      const value = canonical(offered.text);
      const options = requirement.options.map(canonical);
      if (options.includes(value)) return { verdict: 'complies' };
      if (options.some((option) => goesFurther(value, option))) return judge('qualified');
      return offered.claimsEquivalence === true
        ? judge('equivalence_claimed')
        : { verdict: 'deviates' };
    }
    default:
      if (requirement.unit !== 'IP') {
        return unlessLimited(compareNumber(requirement, offered), offered.text);
      }
      // A rating may be written as its text; beside a number, the text is words about it.
      return unlessLimited(
        compareRating(requirement, offered),
        offered.number === undefined ? undefined : offered.text,
      );
  }
}

export function makerStanding(vendorList: VendorList, maker: string | undefined): MakerStanding {
  if (maker === undefined || maker.trim() === '') return 'not_stated';
  const name = makerName(maker);
  if (vendorList.makers.some((listed) => makerName(listed) === name)) return 'listed';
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
