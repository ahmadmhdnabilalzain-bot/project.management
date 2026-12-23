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

/**
 * Uses that may hold the asked one inside them. Our fact is then coarser than the rule, so a
 * mismatch is a question for the host, never "not needed". `mixed` and `other` may hold any use.
 */
const MAY_CONTAIN: Readonly<Record<string, readonly string[]>> = {
  dwelling: ['labour_housing'],
  food: ['hotel', 'retail'],
};

function coarserThan(predicate: Predicate, actual: AttributeValue): boolean {
  if (predicate.attr !== 'buildingUse') return false;
  if (actual === 'mixed' || actual === 'other') return true;
  const asked = 'in' in predicate ? predicate.in : 'eq' in predicate ? [predicate.eq] : [];
  return asked.some((use) => MAY_CONTAIN[String(use)]?.includes(String(actual)) === true);
}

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
  if ('eq' in predicate || 'in' in predicate) {
    const options = 'in' in predicate ? predicate.in : [predicate.eq];
    if (options.some((option) => equal(actual, option))) return 'holds';
    return coarserThan(predicate, actual) ? 'unknown' : 'fails';
  }
  if (typeof actual !== 'number') return 'unknown';
  if ('gte' in predicate) return actual >= predicate.gte ? 'holds' : 'fails';
  return actual <= predicate.lte ? 'holds' : 'fails';
}

/**
 * The starting `applicability` of a requirement row (design §2.4). All predicates must hold. One
 * that fails decides `not_applicable` whatever the others say, because "all must hold" is already
 * false. Otherwise an empty attribute leaves the item `unanswered`, and a `conditional` entry with
 * no predicate at all is a plain yes or no for the host. In a version 2 entry the predicates only
 * narrow who is asked: its question stays open until the host answers it.
 */
export function deriveApplicability(
  entry: {
    readonly status: RequirementEntry['status'];
    readonly appliesWhen: readonly Predicate[];
    readonly schema?: number;
    readonly question?: string | null;
  },
  attributes: ProjectAttributes,
): Applicability {
  const results = entry.appliesWhen.map((predicate) => evaluatePredicate(predicate, attributes));
  if (results.includes('fails')) return 'not_applicable';
  if (results.includes('unknown')) return 'unanswered';
  if (entry.status === 'conditional' && results.length === 0) return 'unanswered';
  const asks = entry.schema === 2 && (entry.question ?? null) !== null;
  if (entry.status === 'conditional' && asks) return 'unanswered';
  return 'applies';
}
