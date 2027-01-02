/** What one revision says: its hash, and what changed against the revision before it. */
import { createHash } from 'node:crypto';
import { makerKey, type RequirementBody, type RequirementRevision } from '@pm/contracts';
import { canonicalJson } from '../../../../platform/audit/canonical-json.js';

export interface RevisionContent {
  readonly systemCode: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly disciplineCode: string;
  readonly specSectionId: string;
  readonly body: RequirementBody;
}

export const contentHash = (content: RevisionContent): string =>
  createHash('sha256').update(canonicalJson(content)).digest('hex');

type Changes = NonNullable<RequirementRevision['difference']>['clauses'];

function changesOf<T>(before: readonly T[], after: readonly T[], key: (row: T) => string): Changes {
  const earlier = new Map(before.map((row) => [key(row), canonicalJson(row)]));
  const later = new Set(after.map(key));
  return {
    added: after.map(key).filter((name) => !earlier.has(name)),
    removed: [...earlier.keys()].filter((name) => !later.has(name)),
    changed: after
      .filter((row) => earlier.has(key(row)) && earlier.get(key(row)) !== canonicalJson(row))
      .map(key),
  };
}

export function differenceBetween(
  before: RequirementBody,
  after: RequirementBody,
): NonNullable<RequirementRevision['difference']> {
  return {
    clauses: changesOf(before.clauses, after.clauses, (row) => row.clause),
    makers: changesOf(before.makers, after.makers, (row) => makerKey(row.name)),
    certificates: canonicalJson(before.certificates) !== canonicalJson(after.certificates),
    orEqual: before.orEqual !== after.orEqual,
  };
}
