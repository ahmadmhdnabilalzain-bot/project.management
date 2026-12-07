/**
 * The key families of the authority module (authority design §2.3). Business code never embeds an
 * emirate, an authority, a number of days or a threshold: all of it is rule-pack data under these keys.
 */

const SLUG = /^[a-z][a-z0-9_]*$/u;

export const AUTHORITY_KEY_FAMILIES = [
  'requirement',
  'inspection_type',
  'clock',
  'soil_investigation',
  'recurring_certificate',
  'checklist',
] as const;
export type AuthorityKeyFamily = (typeof AUTHORITY_KEY_FAMILIES)[number];

/** One entry per jurisdiction: `authority.soil_investigation` has no slug. */
const FAMILIES_WITHOUT_SLUG: ReadonlySet<AuthorityKeyFamily> = new Set(['soil_investigation']);

export type AuthorityKeyProblem =
  'NOT_AUTHORITY_KEY' | 'UNKNOWN_FAMILY' | 'BAD_SLUG' | 'UNEXPECTED_SLUG';

export type ParsedAuthorityKey =
  | { readonly ok: true; readonly family: AuthorityKeyFamily; readonly slug: string | null }
  | { readonly ok: false; readonly problem: AuthorityKeyProblem };

/**
 * Splits `authority.<family>[.<slug>]`. The slug is a lower-case word list (`final_design_approval`).
 * For `recurring_certificate` the slug is the equipment category.
 */
export function parseAuthorityKey(key: string): ParsedAuthorityKey {
  const parts = key.split('.');
  if (parts[0] !== 'authority') return { ok: false, problem: 'NOT_AUTHORITY_KEY' };
  const family = AUTHORITY_KEY_FAMILIES.find((candidate) => candidate === parts[1]);
  if (family === undefined) return { ok: false, problem: 'UNKNOWN_FAMILY' };
  if (FAMILIES_WITHOUT_SLUG.has(family)) {
    return parts.length === 2
      ? { ok: true, family, slug: null }
      : { ok: false, problem: 'UNEXPECTED_SLUG' };
  }
  const slug = parts[2];
  if (parts.length !== 3 || slug === undefined || !SLUG.test(slug)) {
    return { ok: false, problem: 'BAD_SLUG' };
  }
  return { ok: true, family, slug };
}

export const requirementKey = (slug: string): string => `authority.requirement.${slug}`;
