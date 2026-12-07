import type {
  PredicateScalar,
  Predicate,
  ProjectAttributeName,
  RequirementEntry,
} from './requirement-entry.js';

/** A project attribute as the host set it. `null` or absent means the host has not answered. */
export type AttributeValue = string | number | boolean | null;
export type ProjectAttributes = Readonly<Partial<Record<ProjectAttributeName, AttributeValue>>>;

export type PredicateResult = 'holds' | 'fails' | 'unknown';
export type Applicability = 'applies' | 'not_applicable' | 'unanswered';

const equal = (a: AttributeValue, b: PredicateScalar): boolean => a === b;

/**
 * One predicate over one attribute. An empty attribute is `unknown`, never `fails`: the item must
 * ask the host and never drop silently (design §2.3). A number operator on a non-number is also
 * `unknown`, so bad data asks instead of deciding.
 */
export function evaluatePredicate(
  predicate: Predicate,
  attributes: ProjectAttributes,
): PredicateResult {
  const actual = attributes[predicate.attr];
  if (actual === undefined || actual === null) return 'unknown';
  if ('eq' in predicate) return equal(actual, predicate.eq) ? 'holds' : 'fails';
  if ('in' in predicate)
    return predicate.in.some((option) => equal(actual, option)) ? 'holds' : 'fails';
  if (typeof actual !== 'number') return 'unknown';
  if ('gte' in predicate) return actual >= predicate.gte ? 'holds' : 'fails';
  return actual <= predicate.lte ? 'holds' : 'fails';
}

/**
 * The starting `applicability` of a requirement row (design §2.4). All predicates must hold. One
 * that fails decides `not_applicable` whatever the others say, because "all must hold" is already
 * false. Otherwise an empty attribute leaves the item `unanswered`, and a `conditional` entry with
 * no predicate at all is a plain yes or no for the host.
 */
export function deriveApplicability(
  entry: {
    readonly status: RequirementEntry['status'];
    readonly appliesWhen: readonly Predicate[];
  },
  attributes: ProjectAttributes,
): Applicability {
  const results = entry.appliesWhen.map((predicate) => evaluatePredicate(predicate, attributes));
  if (results.includes('fails')) return 'not_applicable';
  if (results.includes('unknown')) return 'unanswered';
  if (entry.status === 'conditional' && results.length === 0) return 'unanswered';
  return 'applies';
}
